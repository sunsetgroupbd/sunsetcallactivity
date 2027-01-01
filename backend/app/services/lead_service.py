"""LeadService — business logic for lead-wise calling workflow and auto-reporting."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, List, Optional, Tuple
import logging
import httpx

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.call_activity import CallActivityEntry
from app.models.lead import Lead, LeadCallLog
from app.models.report import DailyActivityReport, ReportStatus
from app.models.user import User, UserRole
from app.repositories.call_repo import CallActivityRepository
from app.repositories.lead_repo import LeadRepository
from app.repositories.report_repo import ReportRepository
from app.repositories.settings_repo import SettingsRepository
from app.services.call_service import sync_live_lead_counts_to_report
from app.schemas.lead import (
    LeadCallLogRead,
    LeadCallOutcome,
    LeadCreate,
    LeadRead,
    LeadSummaryResponse,
    LeadUpdate,
    LeadTransferPayload,
    LeadTransferPreviewResponse,
    LeadTransferResponse,
    LeadTransferLogRead,
    LeadPipelineSummaryResponse,
    LeadOnboardResponse,
    OnboardedLeadsListResponse,
    OnboardedLeadsSummary,
)
from app.schemas.user import UserRead

logger = logging.getLogger(__name__)


def crm_source_to_lead_source(crm_source: Optional[str]) -> str:
    """Category a New Assignment lead moves to after its first connected call, from the CRM's source name."""
    s = (crm_source or "").lower()
    if "facebook" in s or "fb" in s or "meta" in s:
        return "fb_lead"
    if "fair" in s:
        return "fair_lead"
    if "ref" in s:
        return "reference"
    if "personal" in s:
        return "personal"
    return "cold_lead"


def follow_crm_source(lead: Any, crm_source: Optional[str], from_fair: bool = False) -> bool:
    """A CRM lead's source box follows the CRM (a lead from a CRM fair is a Fair lead).
    A New Assignment lead not called yet stays in that box; its CRM source is used after the first call.
    True if the box changed."""
    if lead.source == "new_assignment" or not (crm_source or from_fair):
        return False
    box = "fair_lead" if from_fair else crm_source_to_lead_source(crm_source)
    if lead.source == box:
        return False
    lead.source = box
    return True


def get_dhaka_date_and_time() -> Tuple[date, datetime, int]:
    """Returns (dhaka_today, dhaka_now_datetime, dhaka_hour)."""
    dhaka_now = datetime.now(timezone.utc) + timedelta(hours=6)
    return dhaka_now.date(), dhaka_now, dhaka_now.hour


def deed_sent(response: Optional[str]) -> bool:
    """The portal took the deed request (HTTP 2xx)."""
    return bool(response and response.startswith("HTTP 2"))


class LeadService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.lead_repo = LeadRepository(db)
        self.report_repo = ReportRepository(db)
        self.call_repo = CallActivityRepository(db)

    @staticmethod
    def _map_source_to_call_category(source: str) -> str:
        s = (source or "").lower().strip()
        if "assign" in s:
            return "new_assignment"
        if "fb" in s or "facebook" in s:
            return "facebook"
        if "fair" in s:
            return "fair_leads"
        if "cold" in s:
            return "new_cold_leads"
        if "ref" in s:
            return "reference"
        if "personal" in s:
            return "personal"
        return "other_not_reached"

    async def get_summary(
        self,
        current_user: User,
        filter_employee_id: Optional[int] = None,
    ) -> LeadSummaryResponse:
        # If employee, strictly restrict to their own leads
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = filter_employee_id if (is_supervisor and filter_employee_id) else (
            None if is_supervisor and not filter_employee_id else current_user.id
        )

        counts = await self.lead_repo.get_summary_counts(target_emp_id)
        return LeadSummaryResponse(**counts)

    @staticmethod
    def _to_lead_read(l: Lead, current_user_id: Optional[int] = None) -> LeadRead:
        call_logs_read: List[LeadCallLogRead] = []
        if l.call_logs:
            for log in l.call_logs:
                caller_name = log.caller.full_name if log.caller else None
                call_logs_read.append(
                    LeadCallLogRead(
                        id=log.id,
                        lead_id=log.lead_id,
                        caller_id=log.caller_id,
                        caller_name=caller_name,
                        from_status=log.from_status,
                        to_status=log.to_status,
                        called_at=log.called_at,
                        call_duration_seconds=log.call_duration_seconds,
                        notes=log.notes,
                    )
                )

        latest_call_read = call_logs_read[0] if call_logs_read else None
        delegated_to_name = l.delegated_to.full_name if getattr(l, "delegated_to", None) else None
        is_delegated_to_me = bool(current_user_id and l.delegated_to_id == current_user_id)
        is_delegated_by_me = bool(current_user_id and l.assigned_to_id == current_user_id and l.delegated_to_id is not None)

        onboarded_by_name = l.onboarded_by.full_name if getattr(l, "onboarded_by", None) else None

        return LeadRead(
            id=l.id,
            name=l.name,
            phone=l.phone,
            source=l.source,
            status=l.status,
            assigned_to_id=l.assigned_to_id,
            assigned_to_name=l.assigned_to.full_name if l.assigned_to else None,
            created_by_id=l.created_by_id,
            lead_date=l.lead_date,
            last_called_at=l.last_called_at,
            total_calls_count=l.total_calls_count,
            notes=l.notes,
            is_active=l.is_active,
            created_at=l.created_at,
            updated_at=l.updated_at,
            latest_call=latest_call_read,
            call_logs=call_logs_read,
            delegated_to_id=l.delegated_to_id,
            delegated_to_name=delegated_to_name,
            delegated_at=l.delegated_at,
            delegation_notes=l.delegation_notes,
            is_delegated_to_me=is_delegated_to_me,
            is_delegated_by_me=is_delegated_by_me,
            is_onboarded=bool(getattr(l, "is_onboarded", False)),
            onboarded_at=getattr(l, "onboarded_at", None),
            onboarded_by_id=getattr(l, "onboarded_by_id", None),
            onboarded_by_name=onboarded_by_name,
            onboard_response=getattr(l, "onboard_response", None),
            deed_requested_at=getattr(l, "deed_requested_at", None),
            deed_requested_by_name=l.deed_requested_by.full_name if getattr(l, "deed_requested_by", None) else None,
            deed_request_note=getattr(l, "deed_request_note", None),
            deed_request_response=getattr(l, "deed_request_response", None),
            fair_id=getattr(l, "fair_id", None),
            fair_name=l.fair.name if getattr(l, "fair", None) else None,
            crm_lead_code=getattr(l, "crm_lead_code", None),
            crm_source=getattr(l, "crm_source", None),
            crm_project=getattr(l, "crm_project", None),
            crm_area=getattr(l, "crm_area", None),
            exchange_assigned_at=getattr(l, "exchange_assigned_at", None),
            exchange_count=getattr(l, "exchange_count", 0) or 0,
            junk_at=getattr(l, "junk_at", None),
            junk_given_at=getattr(l, "junk_given_at", None),
        )

    async def list_leads(
        self,
        current_user: User,
        source: Optional[str] = None,
        status_filter: Optional[str] = None,
        search: Optional[str] = None,
        filter_employee_id: Optional[int] = None,
        delegation_filter: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[LeadRead], int]:
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = filter_employee_id if (is_supervisor and filter_employee_id) else (
            None if is_supervisor and not filter_employee_id else current_user.id
        )

        leads, total = await self.lead_repo.list_leads(
            assigned_to_id=target_emp_id,
            source=source,
            status=status_filter,
            search=search,
            delegation_filter=delegation_filter,
            limit=limit,
            offset=offset,
        )

        lead_reads = [self._to_lead_read(l, current_user.id) for l in leads]
        return lead_reads, total

    async def create_lead(self, data: LeadCreate, current_user: User) -> LeadRead:
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)

        # Sales Executives can only assign to themselves; Admins can assign to any executive
        if is_supervisor:
            assigned_id = data.assigned_to_id or current_user.id
        else:
            assigned_id = current_user.id

        dhaka_today, _, _ = get_dhaka_date_and_time()

        lead = Lead(
            name=data.name.strip(),
            phone=data.phone.strip(),
            source=data.source.lower().strip(),
            status=data.status.lower().strip(),
            assigned_to_id=assigned_id,
            created_by_id=current_user.id,
            lead_date=dhaka_today,
            notes=data.notes.strip() if data.notes else None,
        )

        created = await self.lead_repo.create(lead)

        # Auto-sync today's Draft Call Sheet Total Leads with live lead inventory
        report = await self.report_repo.get_by_employee_and_date(
            employee_id=assigned_id, report_date=dhaka_today
        )
        if not report:
            report = DailyActivityReport(
                employee_id=assigned_id,
                report_date=dhaka_today,
                status=ReportStatus.DRAFT,
            )
            self.db.add(report)
            await self.db.flush()
        await sync_live_lead_counts_to_report(self.db, assigned_id, report)
        await self.db.commit()

        # Reload with relationships
        full_lead = await self.lead_repo.get_by_id(created.id)
        if not full_lead:
            raise HTTPException(status_code=500, detail="Failed to load created lead")

        return self._to_lead_read(full_lead)

    async def record_call_outcome(
        self,
        lead_id: int,
        outcome: LeadCallOutcome,
        current_user: User,
    ) -> LeadRead:
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=404, detail="Lead not found")

        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        is_owner = lead.assigned_to_id == current_user.id
        is_delegated = lead.delegated_to_id == current_user.id
        if not is_supervisor and not is_owner and not is_delegated:
            raise HTTPException(status_code=403, detail="Not authorized to log calls for this lead")

        old_status = lead.status
        new_status = outcome.new_status.lower().strip()
        if new_status not in ("hp", "p", "fup", "ni", "nr"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Choose HP, P, FUP, NI or NR for this call.",
            )
        notes = (outcome.notes or "").strip()

        # Validation: Remarks / Customer Feedback is mandatory for HP, P, FUP, NI. Only NR is optional.
        if new_status != "nr" and not notes:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Call Remarks / Customer Feedback is mandatory when call is connected (HP, P, FUP, NI). Only Not Reached (NR) can be saved without remarks.",
            )

        # The call is counted under the category the lead was in when it was dialed
        call_source = lead.source

        # 1. Save Call Log & update Lead status
        await self.lead_repo.log_call(
            lead=lead,
            caller_id=current_user.id,
            from_status=old_status,
            to_status=new_status,
            duration=outcome.call_duration_seconds,
            notes=notes if notes else None,
        )

        # A New Assignment lead leaves the New Assignment tab after its first connected call
        # and goes to its own category (CRM source Facebook -> FB Lead, Fair -> Fair Lead, ...).
        # Not reached (NR) keeps it in New Assignment.
        if lead.source == "new_assignment" and new_status != "nr":
            lead.source = crm_source_to_lead_source(getattr(lead, "crm_source", None))
            await self.db.flush()

        # 2. Automatic Reporting Bridge: Auto-update today's DailyActivityReport for the person who actually made the call
        await self._auto_update_daily_call_report(
            executive_id=current_user.id,
            lead_source=call_source,
            new_status=new_status,
            via_whatsapp=(outcome.channel or "").lower().strip() == "whatsapp",
        )

        await self.db.commit()

        # Reload updated lead with relationships
        full_lead = await self.lead_repo.get_by_id(lead.id)
        if not full_lead:
            raise HTTPException(status_code=500, detail="Failed to load updated lead")

        return self._to_lead_read(full_lead, current_user.id)

    async def delegate_lead(
        self,
        lead_id: int,
        delegated_to_id: int,
        notes: Optional[str],
        current_user: User,
    ) -> LeadRead:
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        if not is_supervisor and lead.assigned_to_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the lead owner or a supervisor can delegate this lead",
            )

        target_user = await self.db.get(User, delegated_to_id)
        if not target_user:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target employee not found")

        lead.delegated_to_id = delegated_to_id
        lead.delegated_at = datetime.now(timezone.utc)
        lead.delegation_notes = notes.strip() if notes else None
        await self.lead_repo.update(lead)
        await self.db.commit()

        full_lead = await self.lead_repo.get_by_id(lead.id)
        return self._to_lead_read(full_lead, current_user.id)

    async def revoke_delegation(
        self,
        lead_id: int,
        current_user: User,
    ) -> LeadRead:
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        is_owner = lead.assigned_to_id == current_user.id
        is_delegated = lead.delegated_to_id == current_user.id

        if not is_supervisor and not is_owner and not is_delegated:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to revoke delegation for this lead",
            )

        lead.delegated_to_id = None
        lead.delegated_at = None
        lead.delegation_notes = None
        await self.lead_repo.update(lead)
        await self.db.commit()

        full_lead = await self.lead_repo.get_by_id(lead.id)
        return self._to_lead_read(full_lead, current_user.id)

    async def bulk_delegate(
        self,
        delegated_to_id: int,
        notes: Optional[str],
        lead_ids: Optional[List[int]],
        current_user: User,
    ) -> dict:
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)

        target_user = await self.db.get(User, delegated_to_id)
        if not target_user:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target employee not found")

        now = datetime.now(timezone.utc)
        note_str = notes.strip() if notes else None

        if lead_ids:
            stmt = select(Lead).where(Lead.id.in_(lead_ids), Lead.is_active == True)
            if not is_supervisor:
                stmt = stmt.where(Lead.assigned_to_id == current_user.id)
        else:
            stmt = select(Lead).where(Lead.assigned_to_id == current_user.id, Lead.is_active == True)

        res = await self.db.execute(stmt)
        leads = res.scalars().all()
        count = 0
        for l in leads:
            l.delegated_to_id = delegated_to_id
            l.delegated_at = now
            l.delegation_notes = note_str
            count += 1

        await self.db.commit()
        return {
            "success": True,
            "delegated_count": count,
            "delegated_to_name": target_user.full_name,
        }

    async def bulk_revoke_delegation(
        self,
        lead_ids: Optional[List[int]],
        current_user: User,
    ) -> dict:
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)

        if lead_ids:
            stmt = select(Lead).where(Lead.id.in_(lead_ids))
            if not is_supervisor:
                stmt = stmt.where(
                    or_(Lead.assigned_to_id == current_user.id, Lead.delegated_to_id == current_user.id)
                )
        else:
            stmt = select(Lead).where(Lead.assigned_to_id == current_user.id, Lead.delegated_to_id.isnot(None))

        res = await self.db.execute(stmt)
        leads = res.scalars().all()
        count = 0
        for l in leads:
            l.delegated_to_id = None
            l.delegated_at = None
            l.delegation_notes = None
            count += 1

        await self.db.commit()
        return {
            "success": True,
            "revoked_count": count,
        }

    async def get_call_logs(self, lead_id: int, current_user: User) -> List[LeadCallLogRead]:
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        is_owner = lead.assigned_to_id == current_user.id
        is_delegated = lead.delegated_to_id == current_user.id
        if not is_supervisor and not is_owner and not is_delegated:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view remarks for this lead",
            )

        lead_read = self._to_lead_read(lead, current_user.id)
        return lead_read.call_logs

    async def _auto_update_daily_call_report(
        self,
        executive_id: int,
        lead_source: str,
        new_status: str,
        via_whatsapp: bool = False,
    ) -> None:
        """
        Automatically increments dial counts, time slots, and status breakdown
        on the executive's DailyActivityReport and CallActivityEntry for today.
        """
        dhaka_today, _, dhaka_hour = get_dhaka_date_and_time()

        # 1. Find or create today's DailyActivityReport
        report = await self.report_repo.get_by_employee_and_date(
            employee_id=executive_id, report_date=dhaka_today
        )
        if not report:
            report = DailyActivityReport(
                employee_id=executive_id,
                report_date=dhaka_today,
                status=ReportStatus.DRAFT,
            )
            self.db.add(report)
            await self.db.flush()

        if via_whatsapp:
            report.whatsapp_call_count = (report.whatsapp_call_count or 0) + 1

        # 2. Map lead source to CallActivityEntry lead_category
        category_name = self._map_source_to_call_category(lead_source)

        entry = await self.call_repo.get_by_report_and_category(
            report_id=report.id, lead_category=category_name
        )
        if not entry:
            entry = CallActivityEntry(
                report_id=report.id,
                lead_category=category_name,
                slot_10am_1pm=0,
                slot_2pm_5pm=0,
                slot_5pm_6pm=0,
                total_dialed=0,
                total_connected=0,
                lead_status_hp=0,
                lead_status_p=0,
                lead_status_fub=0,
                lead_status_ni=0,
            )
            self.db.add(entry)
            await self.db.flush()

        # 3. Determine time slot in Dhaka Time (UTC+6)
        # Standard business slots:
        # Slot 1: 10:00 AM – 1:00 PM (hour 10, 11, 12, 13)
        # Slot 2: 2:00 PM – 5:00 PM (hour 14, 15, 16)
        # Slot 3: 5:00 PM – 6:00 PM (hour 17, 18)
        if 10 <= dhaka_hour < 14:
            entry.slot_10am_1pm = (entry.slot_10am_1pm or 0) + 1
        elif 14 <= dhaka_hour < 17:
            entry.slot_2pm_5pm = (entry.slot_2pm_5pm or 0) + 1
        elif 17 <= dhaka_hour <= 19:
            entry.slot_5pm_6pm = (entry.slot_5pm_6pm or 0) + 1
        else:
            # Calls outside standard slots default to slot_10am_1pm or slot_5pm_6pm
            if dhaka_hour < 10:
                entry.slot_10am_1pm = (entry.slot_10am_1pm or 0) + 1
            else:
                entry.slot_5pm_6pm = (entry.slot_5pm_6pm or 0) + 1

        # 4. Total dialed is sum of slots
        entry.total_dialed = (
            (entry.slot_10am_1pm or 0)
            + (entry.slot_2pm_5pm or 0)
            + (entry.slot_5pm_6pm or 0)
        )

        # 5. Connected & Status counts
        st = new_status.lower().strip()
        if st != "nr":
            entry.total_connected = (entry.total_connected or 0) + 1

        if st == "hp":
            entry.lead_status_hp = (entry.lead_status_hp or 0) + 1
        elif st == "p":
            entry.lead_status_p = (entry.lead_status_p or 0) + 1
        elif st in ("fup", "fub"):
            entry.lead_status_fub = (entry.lead_status_fub or 0) + 1
        elif st == "ni":
            entry.lead_status_ni = (entry.lead_status_ni or 0) + 1

        await self.db.flush()
        await sync_live_lead_counts_to_report(self.db, executive_id, report)

    async def delete_lead(self, lead_id: int, current_user: User) -> bool:
        """
        Delete a lead permanently.
        Restricted to Administrators.
        """
        if current_user.role != UserRole.ADMIN:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the administrator can delete.",
            )

        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Lead with ID {lead_id} not found.",
            )

        await self.lead_repo.delete(lead)
        return True

    async def get_shareable_colleagues(
        self,
        current_user: User,
        lead_id: Optional[int] = None,
    ) -> List[UserRead]:
        """
        Get colleagues eligible for sharing/delegating calling workflow leads.
        For sales executives / TL / CO: restricts strictly to members of their own group/team.
        """
        from sqlalchemy.orm import selectinload
        from sqlalchemy import or_

        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)

        target_team_id = current_user.team_id
        manager_id = current_user.reporting_manager_id

        if is_admin:
            if lead_id:
                lead = await self.lead_repo.get_by_id(lead_id)
                if lead and lead.assigned_to_id:
                    owner = await self.db.get(User, lead.assigned_to_id)
                    if owner and owner.team_id:
                        target_team_id = owner.team_id
                        manager_id = owner.reporting_manager_id
            else:
                # Superuser listing: return all active employees & leaders
                stmt = (
                    select(User)
                    .options(selectinload(User.team), selectinload(User.reporting_manager))
                    .where(User.is_active == True)
                    .order_by(User.full_name)
                )
                res = await self.db.execute(stmt)
                users = res.scalars().all()
                return [UserRead.model_validate(u) for u in users]

        # Regular sales employee / TL / CO:
        # Group members = same team OR same manager OR direct manager OR subordinates
        group_conditions = []
        if target_team_id is not None:
            group_conditions.append(User.team_id == target_team_id)
        if manager_id is not None:
            group_conditions.append(User.id == manager_id)
            group_conditions.append(User.reporting_manager_id == manager_id)
        # Subordinates if current_user is a TL/manager
        group_conditions.append(User.reporting_manager_id == current_user.id)

        if group_conditions:
            stmt = (
                select(User)
                .options(selectinload(User.team), selectinload(User.reporting_manager))
                .where(
                    User.is_active == True,
                    User.id != current_user.id,
                    or_(*group_conditions),
                )
                .order_by(User.role, User.full_name)
            )
            res = await self.db.execute(stmt)
            users = res.scalars().all()
            if users:
                seen_ids = set()
                result: List[UserRead] = []
                for u in users:
                    if u.id not in seen_ids and u.id != current_user.id:
                        seen_ids.add(u.id)
                        result.append(UserRead.model_validate(u))
                return result

        # Fallback if employee is not assigned to a team or group yet:
        # Return other active sales employees/leaders so the dropdown is not permanently empty
        stmt = (
            select(User)
            .options(selectinload(User.team), selectinload(User.reporting_manager))
            .where(
                User.is_active == True,
                User.id != current_user.id,
            )
            .order_by(User.full_name)
        )
        res = await self.db.execute(stmt)
        users = res.scalars().all()
        seen_ids = set()
        result_fallback: List[UserRead] = []
        for u in users:
            if u.id not in seen_ids and u.id != current_user.id:
                seen_ids.add(u.id)
                result_fallback.append(UserRead.model_validate(u))
        return result_fallback

    # ─── Lead Transfer & Handover Methods (Admin / Sub-Admin Only) ─────────────

    async def get_transfer_preview(
        self,
        from_employee_id: int,
        current_user: User,
    ) -> LeadTransferPreviewResponse:
        """
        Preview active leads summary for an executive before executing handover.
        Strictly restricted to Admin and Sub-Admin.
        """
        if current_user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied. Only Administrators and Sub-Administrators can transfer leads.",
            )

        from_user = await self.db.get(User, from_employee_id)
        if not from_user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Source employee ID {from_employee_id} not found.",
            )

        preview_data = await self.lead_repo.get_transfer_preview(from_employee_id)
        return LeadTransferPreviewResponse(
            from_employee_id=from_employee_id,
            from_employee_name=from_user.full_name,
            **preview_data,
        )

    async def transfer_leads(
        self,
        payload: LeadTransferPayload,
        current_user: User,
    ) -> LeadTransferResponse:
        """
        Permanently reassign lead ownership (e.g. employee resignation or job switch handover).
        Strictly restricted to Admin and Sub-Admin.
        """
        if current_user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied. Only Administrators and Sub-Administrators can transfer leads.",
            )

        if payload.from_employee_id == payload.to_employee_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source employee and target employee cannot be the same person.",
            )

        from_user = await self.db.get(User, payload.from_employee_id)
        if not from_user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Source employee ID {payload.from_employee_id} not found.",
            )

        to_user = await self.db.get(User, payload.to_employee_id)
        if not to_user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Target employee ID {payload.to_employee_id} not found.",
            )

        count = await self.lead_repo.execute_lead_transfer(
            from_employee_id=payload.from_employee_id,
            to_employee_id=payload.to_employee_id,
            transferred_by_id=current_user.id,
            from_employee_name=from_user.full_name,
            to_employee_name=to_user.full_name,
            transferred_by_name=current_user.full_name,
            lead_ids=payload.lead_ids,
            statuses=payload.statuses,
            sources=payload.sources,
            reason=payload.reason,
        )

        await self.db.commit()

        return LeadTransferResponse(
            success=True,
            transferred_count=count,
            from_employee_name=from_user.full_name,
            to_employee_name=to_user.full_name,
            message=f"Successfully transferred {count} lead(s) from {from_user.full_name} to {to_user.full_name}.",
        )

    async def get_transfer_logs(
        self,
        current_user: User,
        from_employee_id: Optional[int] = None,
        to_employee_id: Optional[int] = None,
        lead_id: Optional[int] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> List[LeadTransferLogRead]:
        """
        Retrieve transfer audit history.
        Strictly restricted to Admin and Sub-Admin.
        """
        if current_user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied. Only Administrators and Sub-Administrators can view transfer logs.",
            )

        logs = await self.lead_repo.get_transfer_logs(
            from_employee_id=from_employee_id,
            to_employee_id=to_employee_id,
            lead_id=lead_id,
            limit=limit,
            offset=offset,
        )

        result: List[LeadTransferLogRead] = []
        for lg in logs:
            result.append(
                LeadTransferLogRead(
                    id=lg.id,
                    lead_id=lg.lead_id,
                    lead_name=lg.lead.name if lg.lead else None,
                    lead_phone=lg.lead.phone if lg.lead else None,
                    from_employee_id=lg.from_employee_id,
                    from_employee_name=lg.from_employee.full_name if lg.from_employee else None,
                    to_employee_id=lg.to_employee_id,
                    to_employee_name=lg.to_employee.full_name if lg.to_employee else None,
                    transferred_by_id=lg.transferred_by_id,
                    transferred_by_name=lg.transferred_by.full_name if lg.transferred_by else None,
                    lead_status_at_transfer=lg.lead_status_at_transfer,
                    reason=lg.reason,
                    transferred_at=lg.transferred_at,
                )
            )
        return result

    async def get_pipeline_summary(self, current_user: User) -> LeadPipelineSummaryResponse:
        """
        Retrieve complete company lead pipeline overview and employee-wise breakdown.
        Strictly restricted to Admin and Sub-Admin.
        """
        if current_user.role not in (UserRole.ADMIN, UserRole.SUB_ADMIN):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied. Only Administrators and Sub-Administrators can access the lead pipeline.",
            )

        data = await self.lead_repo.get_pipeline_summary()
        return LeadPipelineSummaryResponse(**data)

    def _portal_lead(self, lead: Lead, user: User, now_utc: datetime) -> dict:
        """The lead as the portal gets it (onboarding and deed request send the same)."""
        owner = lead.assigned_to
        recent_remarks = [
            {
                "to_status": log.to_status,
                "called_at": log.called_at.isoformat() if log.called_at else None,
                "caller_name": log.caller.full_name if log.caller else None,
                "notes": log.notes,
            }
            for log in (lead.call_logs or [])[:10]
        ]
        onboarder = getattr(lead, "onboarded_by", None)
        return {
            "id": lead.id,
            "name": lead.name,
            "phone": lead.phone,
            "status": lead.status,
            "source": lead.source,
            "lead_date": str(lead.lead_date),
            "last_called_at": lead.last_called_at.isoformat() if lead.last_called_at else None,
            "total_calls_count": lead.total_calls_count,
            "notes": lead.notes,
            "owner": {
                "id": lead.assigned_to_id,
                "name": owner.full_name if owner else f"User #{lead.assigned_to_id}",
                "email": owner.email if owner else None,
                "phone": getattr(owner, "phone", None) if owner else None,
            },
            "onboarded_by": {
                "id": lead.onboarded_by_id or user.id,
                "name": onboarder.full_name if onboarder else (user.full_name or user.username),
                "email": onboarder.email if onboarder else user.email,
            },
            "onboarded_at": (lead.onboarded_at or now_utc).isoformat(),
            "call_history": recent_remarks,
        }

    async def _post_to_portal(
        self, payload: dict, url_key: str = "onboard_webhook_url"
    ) -> tuple[bool, Optional[int], Optional[str], str]:
        """
        POST to the portal URL from Settings (``url_key``; falls back to the onboarding URL),
        with the Lead Onboarding API key. Returns (dispatched, status_code, error, log).
        """
        try:
            settings_repo = SettingsRepository(self.db)

            async def value(key: str) -> Optional[str]:
                row = await settings_repo.get("integrations", key)
                return row.value.strip() if (row and row.value and row.value.strip()) else None

            webhook_url = await value(url_key) or (await value("onboard_webhook_url") if url_key != "onboard_webhook_url" else None)
            api_key = await value("onboard_api_key")
            if not webhook_url:
                return False, None, None, "Saved locally. External Webhook URL not configured in Settings."

            headers = {"Content-Type": "application/json", "User-Agent": "Sunset-Dashboard-Onboard-Hook/1.0"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
                headers["X-API-Key"] = api_key
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(webhook_url, json=payload, headers=headers)
            error = f"External API returned HTTP {resp.status_code}" if resp.status_code >= 400 else None
            return True, resp.status_code, error, f"HTTP {resp.status_code}: {resp.text[:1000]}"
        except Exception as e:
            logger.warning("Error sending to the portal: %s", e)
            return False, None, str(e), f"Webhook dispatch error: {e}"

    async def _dispatch_onboard_webhook(
        self,
        lead: Lead,
        user: User,
    ) -> tuple[bool, Optional[int], Optional[str], str]:
        """Send the onboarded lead to the portal. Returns (dispatched, status_code, error, log)."""
        now_utc = datetime.now(timezone.utc)
        payload = {"event": "lead.onboarded", "timestamp": now_utc.isoformat(), "lead": self._portal_lead(lead, user, now_utc)}
        return await self._post_to_portal(payload)

    async def request_deed(self, lead_id: int, current_user: User, note: Optional[str] = None) -> LeadOnboardResponse:
        """
        Booking done: ask the CR portal for the customer's deed. Sent once; a failed send
        (portal down, URL not set yet) can be sent again.
        """
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead or not lead.is_active:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
        allowed = (
            current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
            or current_user.id in (lead.assigned_to_id, lead.delegated_to_id, lead.onboarded_by_id)
        )
        if not allowed:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the customer's executive or an admin can request the deed.")
        if not lead.is_onboarded:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Onboard the customer first, then request the deed.")
        if lead.deed_requested_at and deed_sent(lead.deed_request_response):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The deed is already requested for this customer.")

        now_utc = datetime.now(timezone.utc)
        if not lead.deed_requested_at:
            lead.deed_requested_at = now_utc
            lead.deed_requested_by_id = current_user.id
        if note and note.strip():
            lead.deed_request_note = note.strip()
        by = lead.deed_requested_by or current_user
        payload = {
            "event": "lead.deed_requested",
            "timestamp": now_utc.isoformat(),
            "lead": self._portal_lead(lead, current_user, now_utc),
            "deed_request": {
                "requested_at": lead.deed_requested_at.isoformat(),
                "requested_by": {"id": by.id, "name": by.full_name or by.username, "email": by.email, "phone": getattr(by, "phone", None)},
                "note": lead.deed_request_note,
            },
        }
        dispatched, code, error, log = await self._post_to_portal(payload, "deed_request_url")
        lead.deed_request_response = log
        await self.lead_repo.update(lead)
        await self.db.commit()
        await self.db.refresh(lead)

        ok = deed_sent(log)
        return LeadOnboardResponse(
            success=ok,
            message="Deed request sent to the portal." if ok else f"Deed request saved, but not sent: {error or log}",
            lead=self._to_lead_read(lead, current_user.id),
            webhook_dispatched=dispatched,
            webhook_status_code=code,
            webhook_error=error,
        )

    async def onboard_lead(
        self,
        lead_id: int,
        current_user: User,
    ) -> LeadOnboardResponse:
        """
        Onboard a lead and push its details to the external web app platform via Webhook/API.
        Once an employee onboards a lead, this action is permanent and cannot be canceled or reverted.
        """
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        is_owner = lead.assigned_to_id == current_user.id
        is_delegated = lead.delegated_to_id == current_user.id

        if not (is_admin or is_owner or is_delegated):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to onboard this lead. Only the lead owner or an administrator can onboard it.",
            )

        # Irreversible check: Once onboarded, employee or supervisor cannot cancel or redo
        if lead.is_onboarded:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This lead has already been onboarded. Use Retry Sync if the webhook previously failed.",
            )

        # Mark lead as onboarded
        now_utc = datetime.now(timezone.utc)
        lead.is_onboarded = True
        lead.onboarded_at = now_utc
        lead.onboarded_by_id = current_user.id

        webhook_dispatched, webhook_status_code, webhook_error, dispatch_log = (
            await self._dispatch_onboard_webhook(lead, current_user)
        )

        lead.onboard_response = dispatch_log
        await self.lead_repo.update(lead)
        await self.db.commit()
        await self.db.refresh(lead)

        return LeadOnboardResponse(
            success=True,
            message="Lead onboarded successfully and permanently locked.",
            lead=self._to_lead_read(lead, current_user.id),
            webhook_dispatched=webhook_dispatched,
            webhook_status_code=webhook_status_code,
            webhook_error=webhook_error,
        )

    async def resend_onboard_lead(
        self,
        lead_id: int,
        current_user: User,
    ) -> LeadOnboardResponse:
        """
        Manually resend/retry an onboarded lead's webhook sync to the external platform.
        """
        lead = await self.lead_repo.get_by_id(lead_id)
        if not lead:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        is_owner = lead.assigned_to_id == current_user.id
        is_onboarder = lead.onboarded_by_id == current_user.id

        if not (is_admin or is_owner or is_onboarder):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to resend this lead.",
            )

        if not lead.is_onboarded:
            lead.is_onboarded = True
            lead.onboarded_at = datetime.now(timezone.utc)
            lead.onboarded_by_id = current_user.id

        webhook_dispatched, webhook_status_code, webhook_error, dispatch_log = (
            await self._dispatch_onboard_webhook(lead, current_user)
        )

        lead.onboard_response = dispatch_log
        await self.lead_repo.update(lead)
        await self.db.commit()
        await self.db.refresh(lead)

        is_success = webhook_dispatched and (webhook_status_code is not None and 200 <= webhook_status_code < 300)
        return LeadOnboardResponse(
            success=is_success,
            message="Lead resent to external platform successfully." if is_success else f"Sync attempt: {dispatch_log}",
            lead=self._to_lead_read(lead, current_user.id),
            webhook_dispatched=webhook_dispatched,
            webhook_status_code=webhook_status_code,
            webhook_error=webhook_error,
        )

    async def resend_all_failed_onboard(
        self,
        current_user: User,
    ) -> dict:
        """
        Resend all onboarded leads whose previous webhook sync failed or was rejected.
        Admin & Sub-Admin only.
        """
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        if not is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only administrators can bulk resend webhooks.",
            )

        all_onboarded, _, _, _, _ = await self.lead_repo.list_onboarded_leads(limit=500)

        to_resend = []
        for l in all_onboarded:
            resp = (l.onboard_response or "").lower()
            if not resp.startswith("http 20") or "error" in resp or "404" in resp or "failed" in resp:
                to_resend.append(l)

        target_list = to_resend if to_resend else all_onboarded

        succeeded = 0
        failed = 0
        for l in target_list:
            dispatched, code, err, log = await self._dispatch_onboard_webhook(l, current_user)
            l.onboard_response = log
            await self.lead_repo.update(l)
            if dispatched and code and 200 <= code < 300:
                succeeded += 1
            else:
                failed += 1

        await self.db.commit()

        return {
            "success": True,
            "total": len(target_list),
            "succeeded": succeeded,
            "failed": failed,
            "message": f"Processed {len(target_list)} lead(s): {succeeded} synced successfully, {failed} failed.",
        }

    async def list_onboarded_leads(
        self,
        current_user: User,
        filter_employee_id: Optional[int] = None,
        search: Optional[str] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> OnboardedLeadsListResponse:
        """
        List all onboarded leads.
        Admins/Sub-admins can view all executives or filter by executive.
        Regular sales executives only see their own onboarded leads.
        """
        is_supervisor = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = filter_employee_id if (is_supervisor and filter_employee_id) else (
            None if is_supervisor and not filter_employee_id else current_user.id
        )

        leads, total, total_all_time, total_today, total_this_month = await self.lead_repo.list_onboarded_leads(
            assigned_to_id=target_emp_id,
            search=search,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )

        items = [self._to_lead_read(l, current_user.id) for l in leads]
        return OnboardedLeadsListResponse(
            items=items,
            total=total,
            limit=limit,
            offset=offset,
            summary=OnboardedLeadsSummary(
                total_onboarded=total_all_time,
                onboarded_today=total_today,
                onboarded_this_month=total_this_month,
            ),
        )

