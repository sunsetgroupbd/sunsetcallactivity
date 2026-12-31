"""
Fairs and bulk fair-lead entry.

Executives at a fair type only phone numbers; the numbers become Fair Leads
(source "fair_lead", no name yet) and the name / stage are filled in later.
A number that is already a lead anywhere is skipped.
"""
from __future__ import annotations

import re
from collections import defaultdict
from typing import Dict, Iterable, List, Optional, Sequence

from fastapi import HTTPException
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fair import Fair
from app.models.lead import Lead
from app.models.user import User, UserRole
from app.repositories.report_repo import ReportRepository
from app.schemas.fair import (
    ExistingPhone,
    FairCreate,
    FairLeadDetails,
    FairLeadItem,
    FairLeadsCreated,
    FairLeadsList,
    FairReport,
    FairReportRow,
    FairStats,
    FairUpdate,
    PhoneCheckResult,
)
from app.services.call_service import sync_live_lead_counts_to_report
from app.services.lead_service import get_dhaka_date_and_time

FAIR_SOURCE = "fair_lead"
_BD_MOBILE = re.compile(r"^01[3-9]\d{8}$")


def normalize_bd_mobile(raw: Optional[str]) -> Optional[str]:
    """'01712-345678', '+8801712345678', '8801712345678', '1712345678' -> '01712345678'; None if not a BD mobile."""
    d = "".join(ch for ch in (raw or "") if ch.isdigit())
    if len(d) == 13 and d.startswith("880"):
        d = d[2:]
    elif len(d) == 10 and d.startswith("1"):
        d = "0" + d
    return d if _BD_MOBILE.match(d) else None


def _is_supervisor(user: User) -> bool:
    return user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)


def _item(lead: Lead, fair_name: Optional[str]) -> FairLeadItem:
    return FairLeadItem(
        id=lead.id, phone=lead.phone, name=lead.name or "", status=lead.status,
        fair_id=lead.fair_id, fair_name=fair_name, lead_date=lead.lead_date,
    )


class FairService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ── fairs ─────────────────────────────────────────────────────────────────

    async def list_fairs(self, current_only: bool) -> List[Fair]:
        stmt = select(Fair).order_by(Fair.start_date.desc(), Fair.id.desc())
        if current_only:
            today, _, _ = get_dhaka_date_and_time()
            # running now or coming up; the picker shows these
            stmt = stmt.where(Fair.is_active.is_(True), Fair.end_date >= today)
        return list((await self.db.execute(stmt)).scalars().all())

    async def create_fair(self, data: FairCreate, user: User) -> Fair:
        fair = Fair(
            name=data.name.strip(), start_date=data.start_date, end_date=data.end_date,
            place=(data.place or "").strip() or None, is_active=data.is_active, created_by_id=user.id,
        )
        self.db.add(fair)
        await self.db.commit()
        await self.db.refresh(fair)
        return fair

    async def _get_fair(self, fair_id: int) -> Fair:
        fair = await self.db.get(Fair, fair_id)
        if not fair:
            raise HTTPException(status_code=404, detail="Fair not found.")
        return fair

    async def update_fair(self, fair_id: int, data: FairUpdate) -> Fair:
        fair = await self._get_fair(fair_id)
        sent = data.model_fields_set
        if fair.crm_id and sent & {"name", "start_date", "end_date"}:
            raise HTTPException(status_code=400, detail="This fair comes from the CRM. Change its name and dates in the CRM.")
        if "name" in sent and data.name:
            fair.name = data.name.strip()
        if "start_date" in sent and data.start_date:
            fair.start_date = data.start_date
        if "end_date" in sent and data.end_date:
            fair.end_date = data.end_date
        if "place" in sent:
            fair.place = (data.place or "").strip() or None
        if "is_active" in sent and data.is_active is not None:
            fair.is_active = data.is_active
        if fair.end_date < fair.start_date:
            raise HTTPException(status_code=422, detail="End date cannot be before the start date.")
        await self.db.commit()
        await self.db.refresh(fair)
        return fair

    async def delete_fair(self, fair_id: int) -> None:
        fair = await self._get_fair(fair_id)
        if fair.crm_id:
            if fair.crm_removed_at is None:
                raise HTTPException(status_code=400, detail="This fair comes from the CRM. Delete it in the CRM, or hide it here.")
            # deleted in the CRM: allowed only while no lead points to it, so reports keep their fair
            used = (await self.db.execute(select(func.count()).select_from(Lead).where(Lead.fair_id == fair_id))).scalar_one()
            if used:
                raise HTTPException(
                    status_code=400,
                    detail=f"This fair has {used} lead(s), so it stays (hidden) to keep their fair in reports.",
                )
        # its leads stay, as fair leads with no fair chosen
        await self.db.execute(update(Lead).where(Lead.fair_id == fair_id).values(fair_id=None))
        await self.db.delete(fair)
        await self.db.commit()

    async def report(self) -> FairReport:
        fairs = await self.list_fairs(current_only=False)
        stats: Dict[Optional[int], FairStats] = defaultdict(FairStats)
        executives: Dict[Optional[int], set] = defaultdict(set)
        rows = (
            await self.db.execute(
                select(Lead.fair_id, Lead.status, Lead.is_onboarded, Lead.name, Lead.assigned_to_id).where(
                    Lead.source == FAIR_SOURCE, Lead.is_active.is_(True)
                )
            )
        ).all()
        for fair_id, st, onboarded, name, owner in rows:
            s = stats[fair_id]
            s.total += 1
            if onboarded:
                s.onboarded += 1
            elif st in ("hp", "p", "fup", "ni", "nr"):
                setattr(s, st, getattr(s, st) + 1)
            if not (name or "").strip():
                s.no_name += 1
            executives[fair_id].add(owner)
        return FairReport(
            fairs=[
                FairReportRow.model_validate(f, from_attributes=True).model_copy(
                    update={"stats": stats.get(f.id, FairStats()), "executives": len(executives.get(f.id, ()))}
                )
                for f in fairs
            ],
            no_fair=stats.get(None, FairStats()),
        )

    # ── bulk fair leads ──────────────────────────────────────────────────────

    def _target(self, user: User, employee_id: Optional[int]) -> int:
        return employee_id if (_is_supervisor(user) and employee_id) else user.id

    async def _existing(self, phones: Sequence[str], owner: int) -> Dict[str, ExistingPhone]:
        """Leads (any executive) whose phone matches, keyed by the clean number."""
        found: Dict[str, ExistingPhone] = {}
        wanted = {p[1:]: p for p in phones}  # last 10 digits -> clean number
        keys = list(wanted)
        for i in range(0, len(keys), 100):
            chunk = keys[i : i + 100]
            res = await self.db.execute(
                select(Lead.phone, Lead.name, Lead.assigned_to_id, User.full_name)
                .join(User, User.id == Lead.assigned_to_id, isouter=True)
                .where(or_(*[Lead.phone.like(f"%{k}") for k in chunk]))
            )
            for phone, name, owner_id, owner_name in res.all():
                digits = "".join(ch for ch in phone or "" if ch.isdigit())
                clean = wanted.get(digits[-10:])
                if clean and clean not in found:
                    found[clean] = ExistingPhone(
                        phone=clean, lead_name=(name or "").strip() or clean, owner_name=owner_name, mine=owner_id == owner
                    )
        return found

    async def check(self, phones: Iterable[str], user: User, employee_id: Optional[int]) -> PhoneCheckResult:
        clean: List[str] = []
        invalid: List[str] = []
        repeated: List[str] = []
        seen = set()
        for raw in phones:
            if not (raw or "").strip():
                continue
            num = normalize_bd_mobile(raw)
            if not num:
                invalid.append(raw.strip())
            elif num in seen:
                if num not in repeated:
                    repeated.append(num)
            else:
                seen.add(num)
                clean.append(num)
        existing = await self._existing(clean, self._target(user, employee_id)) if clean else {}
        return PhoneCheckResult(
            new=[p for p in clean if p not in existing],
            invalid=invalid,
            repeated=repeated,
            existing=list(existing.values()),
        )

    async def _sync_today(self, employee_id: int) -> None:
        today, _, _ = get_dhaka_date_and_time()
        report = await ReportRepository(self.db).get_or_create(employee_id, today)
        await sync_live_lead_counts_to_report(self.db, employee_id, report)

    async def create_leads(
        self,
        phones: List[str],
        fair_id: Optional[int],
        user: User,
        employee_id: Optional[int],
        names: Optional[List[str]] = None,
    ) -> FairLeadsCreated:
        fair_name = None
        if fair_id is not None:
            fair_name = (await self._get_fair(fair_id)).name
        owner = self._target(user, employee_id)
        result = await self.check(phones, user, employee_id)
        if not result.new:
            return FairLeadsCreated(created=[], check=result)

        # clean number -> the first name typed next to it
        name_of: Dict[str, str] = {}
        for raw, nm in zip(phones, names or []):
            num = normalize_bd_mobile(raw or "")
            nm = " ".join((nm or "").split())[:200]
            if num and nm and num not in name_of:
                name_of[num] = nm

        today, _, _ = get_dhaka_date_and_time()
        leads = [
            Lead(
                name=name_of.get(p, ""), phone=p, source=FAIR_SOURCE, status="fup", assigned_to_id=owner,
                created_by_id=user.id, lead_date=today, fair_id=fair_id,
            )
            for p in result.new
        ]
        self.db.add_all(leads)
        await self.db.flush()
        await self._sync_today(owner)
        await self.db.commit()
        return FairLeadsCreated(created=[_item(l, fair_name) for l in leads], check=result)

    async def _owned_leads(self, ids: Sequence[int], user: User) -> List[Lead]:
        rows = list((await self.db.execute(select(Lead).where(Lead.id.in_(list(ids))))).scalars().unique().all())
        if len(rows) != len(set(ids)):
            raise HTTPException(status_code=404, detail="Some leads were not found.")
        if not _is_supervisor(user):
            for l in rows:
                if user.id not in (l.assigned_to_id, l.delegated_to_id):
                    raise HTTPException(status_code=403, detail="You can only change your own leads.")
        return rows

    async def list_leads(self, user: User, employee_id: Optional[int], which: str) -> FairLeadsList:
        owner = self._target(user, employee_id)
        base = [Lead.source == FAIR_SOURCE, Lead.assigned_to_id == owner, Lead.is_active.is_(True)]
        no_name_cond = func.trim(Lead.name) == ""
        no_fair_cond = Lead.fair_id.is_(None)
        counts = (
            await self.db.execute(
                select(
                    func.count().filter(no_name_cond),
                    func.count().filter(no_fair_cond),
                ).where(*base)
            )
        ).one()
        cond = {"no_name": no_name_cond, "no_fair": no_fair_cond}.get(which)
        stmt = select(Lead.id, Lead.phone, Lead.name, Lead.status, Lead.fair_id, Fair.name, Lead.lead_date).join(
            Fair, Fair.id == Lead.fair_id, isouter=True
        ).where(*base, Lead.is_onboarded.is_(False))
        if cond is not None:
            stmt = stmt.where(cond)
        stmt = stmt.order_by(Lead.created_at.desc(), Lead.id.desc()).limit(300)
        items = [
            FairLeadItem(id=i, phone=ph, name=nm or "", status=st, fair_id=fid, fair_name=fname, lead_date=d)
            for i, ph, nm, st, fid, fname, d in (await self.db.execute(stmt)).all()
        ]
        return FairLeadsList(items=items, no_name=counts[0] or 0, no_fair=counts[1] or 0)

    async def save_details(self, data: FairLeadDetails, user: User) -> int:
        leads = {l.id: l for l in await self._owned_leads([i.id for i in data.items], user)}
        owners = set()
        changed = 0
        for item in data.items:
            lead = leads[item.id]
            sent = item.model_fields_set
            if "name" in sent and item.name is not None and item.name.strip() != (lead.name or ""):
                lead.name = item.name.strip()
                changed += 1
            if "status" in sent and item.status and item.status != lead.status and not lead.is_onboarded:
                lead.status = item.status
                owners.add(lead.assigned_to_id)
                changed += 1
        await self.db.flush()
        for owner in owners:
            await self._sync_today(owner)
        await self.db.commit()
        return changed

    async def assign_fair(self, lead_ids: List[int], fair_id: int, user: User) -> int:
        await self._get_fair(fair_id)
        leads = await self._owned_leads(lead_ids, user)
        for l in leads:
            if l.source != FAIR_SOURCE:
                raise HTTPException(status_code=422, detail="Only fair leads can be given a fair.")
            l.fair_id = fair_id
        await self.db.commit()
        return len(leads)
