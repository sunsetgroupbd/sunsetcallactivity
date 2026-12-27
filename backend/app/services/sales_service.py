"""
SalesService — business logic and calculations for sales/collection entries.

FINANCIAL RULES (documented):
  actual_collection_categories: amounts that represent money physically collected today.
    - new_sales_collection
    - tb_collection
    - emi_collection

  commitment_categories: promises of future payment — NEVER add to actual collections.
    - new_sales_commit_payment, new_sales_commit_payment_2, new_sales_commit_payment_3
    - total_token_to_booking_commit, total_token_to_booking_commit_2, total_token_to_booking_commit_3

  sales_categories: booked/contracted sales (separate from cash collected).
    - total_sales
    - new_sales

All amounts in BDT using Python Decimal arithmetic.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional, Sequence

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead
from app.models.report import DailyActivityReport, ReportStatus
from app.models.sales_collection import SalesCollectionEntry
from app.models.user import User, UserRole
from app.repositories.report_repo import ReportRepository
from app.repositories.sales_repo import SalesCollectionRepository
from app.schemas.sales_collection import (
    CommitmentItemRead,
    CommitmentPipelineResponse,
    LeadPaymentItem,
    LeadPaymentsRead,
    QuickEntryCreate,
    QuickEntryResult,
    SalesCollectionEntryCreate,
    SalesCollectionEntryRead,
    SalesCollectionEntryUpdate,
)

# Stable category keys — display labels come from AppSettings
ACTUAL_COLLECTION_CATEGORIES = {
    "new_sales_collection",
    "tb_collection",
    "emi_collection",
    "other_collection",
}
COMMITMENT_CATEGORIES = {
    "new_sales_commit_payment",
    "new_sales_commit_payment_1",
    "new_sales_commit_payment_2",
    "new_sales_commit_payment_3",
    "total_token_to_booking_commit",
    "total_token_to_booking_commit_2",
    "total_token_to_booking_commit_3",
    "tb_commit_payment_1",
    "tb_commit_payment_2",
    "tb_commit_payment_3",
    "emi_commit_payment",
    "emi_commit_payment_1",
    "emi_commit_payment_2",
    "emi_commit_payment_3",
}
SALES_CATEGORIES = {"total_sales", "new_sales", "new_sales_collection"}
TB_COLLECTION_CATEGORIES = {"tb_collection"}

# Quick entry by customer: what each kind of customer can be given
EMI_ENTRY_CATEGORIES = {"emi_collection", "emi_commit_payment_1", "emi_commit_payment_2", "emi_commit_payment_3"}
NEW_SALE_ENTRY_CATEGORIES = {
    "new_sales_collection", "new_sales_commit_payment_1", "new_sales_commit_payment_2", "new_sales_commit_payment_3",
    "tb_collection", "tb_commit_payment_1", "tb_commit_payment_2", "tb_commit_payment_3",
}
QUICK_ENTRY_CATEGORIES = EMI_ENTRY_CATEGORIES | NEW_SALE_ENTRY_CATEGORIES | {"other_collection"}
BACKDATE_DAYS = 7  # executives can enter up to this many days back; admins any day


def _dhaka_today() -> date:
    return (datetime.now(timezone.utc) + timedelta(hours=6)).date()


class SalesService:
    def __init__(self, db: AsyncSession) -> None:
        self.repo = SalesCollectionRepository(db)
        self.report_repo = ReportRepository(db)

    async def get_entries(
        self, report_id: int, current_user: User
    ) -> Sequence[SalesCollectionEntry]:
        await self._load_and_check_report(report_id, current_user)
        return await self.repo.get_by_report(report_id)

    async def create_entry(
        self,
        report_id: int,
        data: SalesCollectionEntryCreate,
        current_user: User,
    ) -> SalesCollectionEntry:
        report = await self._load_and_check_report(report_id, current_user)
        self._guard_submitted(report, current_user)
        entry = SalesCollectionEntry(
            report_id=report_id,
            **data.model_dump(),
        )
        return await self.repo.create(entry)

    async def quick_create(self, data: QuickEntryCreate, current_user: User) -> QuickEntryResult:
        """Sales / collection for one customer (picked lead, or typed name and phone),
        saved into the report of the day the money came (made if missing)."""
        supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        today = _dhaka_today()
        if data.entry_date > today:
            raise HTTPException(status_code=422, detail="The date cannot be in the future. Put future payments as a commitment.")
        if not supervisor and (today - data.entry_date).days > BACKDATE_DAYS:
            raise HTTPException(
                status_code=422,
                detail=f"You can enter up to {BACKDATE_DAYS} days back. Ask an admin for older dates.",
            )

        lead: Optional[Lead] = None
        if data.lead_id is not None:
            lead = await self.repo.db.get(Lead, data.lead_id)
            if not lead or not lead.is_active:
                raise HTTPException(status_code=404, detail="Customer not found.")
            if not supervisor and current_user.id not in (lead.assigned_to_id, lead.delegated_to_id):
                raise HTTPException(status_code=403, detail="This customer is not yours.")

        if supervisor:
            employee_id = data.employee_id or (lead.assigned_to_id if lead else None)
            if not employee_id:
                raise HTTPException(status_code=422, detail="Pick the executive first.")
        else:
            employee_id = current_user.id

        name = (lead.name if lead and lead.name else None) or (data.customer_name or "").strip() or None
        phone = (lead.phone if lead else None) or (data.customer_phone or "").strip() or None
        if not lead and not (name or phone):
            raise HTTPException(status_code=422, detail="Pick a customer, or type the name or phone.")

        allowed = QUICK_ENTRY_CATEGORIES
        if lead is not None:
            allowed = EMI_ENTRY_CATEGORIES if lead.is_onboarded else NEW_SALE_ENTRY_CATEGORIES
        for line in data.lines:
            if line.category not in allowed:
                kind = "an onboarded customer (EMI)" if lead and lead.is_onboarded else "a new customer (New Sale / TB)"
                raise HTTPException(status_code=422, detail=f"{line.category} is not for {kind}.")
            if line.category in COMMITMENT_CATEGORIES:
                if not line.expected_payment_date:
                    raise HTTPException(status_code=422, detail="Every commitment needs the date it will be paid.")
                if line.expected_payment_date < data.entry_date:
                    raise HTTPException(status_code=422, detail="A commitment date cannot be before the entry date.")

        report = await self.report_repo.get_by_employee_and_date(employee_id, data.entry_date)
        if report is None:
            report = await self.report_repo.create(
                DailyActivityReport(employee_id=employee_id, report_date=data.entry_date, status=ReportStatus.DRAFT)
            )
        self._guard_submitted(report, current_user)

        created = []
        for line in data.lines:
            created.append(
                await self.repo.create(
                    SalesCollectionEntry(
                        report_id=report.id,
                        category=line.category,
                        amount=line.amount,
                        lead_id=lead.id if lead else None,
                        customer_name=name,
                        customer_phone=phone,
                        payment_method=line.payment_method if line.category not in COMMITMENT_CATEGORIES else None,
                        reference=(data.reference or "").strip() or None,
                        notes=(data.notes or "").strip() or None,
                        expected_payment_date=line.expected_payment_date if line.category in COMMITMENT_CATEGORIES else None,
                        commitment_percentage=line.commitment_percentage if line.category in COMMITMENT_CATEGORIES else None,
                    )
                )
            )
        new_sale = any(l.category.startswith("new_sales_") for l in data.lines)
        return QuickEntryResult(
            report_id=report.id,
            report_date=report.report_date,
            entries=[SalesCollectionEntryRead.model_validate(e) for e in created],
            lead_id=lead.id if lead else None,
            lead_onboarded=lead.is_onboarded if lead else None,
            suggest_onboard=bool(lead and not lead.is_onboarded and new_sale),
        )

    async def lead_payments(self, lead_id: int, current_user: User, limit: int = 50) -> LeadPaymentsRead:
        """Latest sales / collection entries of one customer (newest first)."""
        lead = await self.repo.db.get(Lead, lead_id)
        if not lead:
            raise HTTPException(status_code=404, detail="Customer not found.")
        supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        if not supervisor and current_user.id not in (lead.assigned_to_id, lead.delegated_to_id):
            raise HTTPException(status_code=403, detail="This customer is not yours.")
        rows = (
            await self.repo.db.execute(
                select(SalesCollectionEntry, DailyActivityReport.report_date, User.full_name)
                .join(DailyActivityReport, DailyActivityReport.id == SalesCollectionEntry.report_id)
                .join(User, User.id == DailyActivityReport.employee_id)
                .where(
                    or_(
                        SalesCollectionEntry.lead_id == lead_id,
                        # entries typed before customers could be picked: same phone
                        (SalesCollectionEntry.lead_id.is_(None)) & (SalesCollectionEntry.customer_phone == lead.phone),
                    )
                )
                .order_by(DailyActivityReport.report_date.desc(), SalesCollectionEntry.id.desc())
                .limit(limit)
            )
        ).all()
        return LeadPaymentsRead(
            lead_id=lead_id,
            entries=[
                LeadPaymentItem(
                    id=e.id, report_date=d, category=e.category, amount=e.amount,
                    expected_payment_date=e.expected_payment_date, payment_method=e.payment_method, employee_name=n,
                )
                for e, d, n in rows
            ],
        )

    async def update_entry(
        self,
        entry_id: int,
        data: SalesCollectionEntryUpdate,
        current_user: User,
    ) -> SalesCollectionEntry:
        entry = await self.repo.get_by_id(entry_id)
        if not entry:
            raise HTTPException(status_code=404, detail="Entry not found")
        report = await self._load_and_check_report(entry.report_id, current_user)
        self._guard_submitted(report, current_user)

        update_data = data.model_dump(exclude_unset=True)
        reschedule_reason = update_data.pop("reschedule_reason", None)

        # Audit trail: check if expected_payment_date is changing from a previously set date
        if "expected_payment_date" in update_data:
            new_date = update_data["expected_payment_date"]
            old_date = entry.expected_payment_date
            if old_date is not None and new_date is not None and old_date != new_date:
                history = list(entry.reschedule_history or [])
                history.append({
                    "old_date": str(old_date),
                    "new_date": str(new_date),
                    "reason": reschedule_reason.strip() if reschedule_reason else "Date shifted by client",
                    "changed_at": datetime.now(timezone.utc).isoformat(),
                    "changed_by": current_user.full_name or current_user.username,
                })
                entry.reschedule_history = history
                entry.reschedule_count = len(history)

        for field, value in update_data.items():
            setattr(entry, field, value)
        return await self.repo.update(entry)

    async def delete_entry(self, entry_id: int, current_user: User) -> None:
        entry = await self.repo.get_by_id(entry_id)
        if not entry:
            raise HTTPException(status_code=404, detail="Entry not found")
        report = await self._load_and_check_report(entry.report_id, current_user)
        self._guard_submitted(report, current_user)
        await self.repo.delete(entry)

    async def get_commitments_pipeline(
        self,
        current_user: User,
        employee_id: Optional[int] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
    ) -> CommitmentPipelineResponse:
        target_emp_id = None
        if current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            target_emp_id = employee_id
        else:
            target_emp_id = current_user.id

        today = date.today()
        rows = await self.repo.get_commitments(
            employee_id=target_emp_id,
            date_from=date_from,
            date_to=date_to,
            commitment_categories=COMMITMENT_CATEGORIES,
        )

        items: list[CommitmentItemRead] = []
        total_promised = Decimal("0")
        rescheduled_count = 0

        for entry, rep, emp in rows:
            status = "upcoming"
            if entry.expected_payment_date:
                if entry.expected_payment_date < today:
                    status = "overdue"
                elif entry.expected_payment_date == today:
                    status = "due_today"
                else:
                    status = "upcoming"
            else:
                status = "no_date"

            if entry.reschedule_count and entry.reschedule_count > 0:
                rescheduled_count += 1

            total_promised += Decimal(str(entry.amount or 0))

            items.append(
                CommitmentItemRead(
                    id=entry.id,
                    report_id=entry.report_id,
                    report_date=rep.report_date,
                    employee_id=emp.id,
                    employee_name=emp.full_name,
                    category=entry.category,
                    amount=Decimal(str(entry.amount)),
                    customer_name=entry.customer_name,
                    customer_phone=entry.customer_phone,
                    expected_payment_date=entry.expected_payment_date,
                    commitment_percentage=entry.commitment_percentage,
                    reschedule_count=entry.reschedule_count or 0,
                    reschedule_history=entry.reschedule_history,
                    payment_method=entry.payment_method,
                    reference=entry.reference,
                    notes=entry.notes,
                    status=status,
                )
            )

        return CommitmentPipelineResponse(
            total_promised_amount=total_promised,
            total_commitments=len(items),
            rescheduled_count=rescheduled_count,
            items=items,
        )

    # ── Financial calculation helpers (reused by dashboard service) ──────────

    @staticmethod
    def calc_totals(
        entries: Sequence[SalesCollectionEntry],
    ) -> dict[str, Decimal]:
        """
        Compute financial totals from a list of SalesCollectionEntry rows.
        Returns a dict with:
          total_new_sales         — sum of new_sales category
          total_actual_collection — sum of actual collection categories (cash in)
          total_sales_commitments — sum of new-sales commitment categories
          total_tb_commitments    — sum of token-to-booking commitment categories
        """
        totals: dict[str, Decimal] = {
            "total_new_sales": Decimal("0.00"),
            "total_actual_collection": Decimal("0.00"),
            "total_sales_commitments": Decimal("0.00"),
            "total_tb_collection": Decimal("0.00"),
            "total_tb_commitments": Decimal("0.00"),
            "total_emi_collection": Decimal("0.00"),
            "total_emi_commitments": Decimal("0.00"),
        }
        for entry in entries:
            cat = entry.category
            amount = Decimal(str(entry.amount))
            if cat in SALES_CATEGORIES:
                totals["total_new_sales"] += amount
            if cat in ACTUAL_COLLECTION_CATEGORIES:
                totals["total_actual_collection"] += amount
            if cat in TB_COLLECTION_CATEGORIES:
                totals["total_tb_collection"] += amount
            if cat == "emi_collection":
                totals["total_emi_collection"] += amount
            if cat in COMMITMENT_CATEGORIES:
                if cat.startswith("new_sales"):
                    totals["total_sales_commitments"] += amount
                elif cat.startswith("emi"):
                    totals["total_emi_commitments"] += amount
                else:
                    totals["total_tb_commitments"] += amount
        return totals

    async def _load_and_check_report(
        self, report_id: int, current_user: User
    ) -> DailyActivityReport:
        report = await self.report_repo.get_by_id(report_id)
        if not report:
            raise HTTPException(status_code=404, detail="Report not found")
        if current_user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN) and report.employee_id != current_user.id:
            raise HTTPException(status_code=403, detail="Access denied")
        return report

    @staticmethod
    def _guard_submitted(report: DailyActivityReport, user: User) -> None:
        if report.status == ReportStatus.SUBMITTED and user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            raise HTTPException(
                status_code=403, detail="Cannot edit entries in a submitted report."
            )
