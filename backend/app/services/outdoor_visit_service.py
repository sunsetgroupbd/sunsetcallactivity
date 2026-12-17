"""OutdoorVisitService — meetings and visits: customer indoor/outdoor meetings, fair, team and MG.

Every meeting is one OutdoorVisitLog row with a start and end time. The daily report's
meeting slots (MeetingActivityEntry) are recalculated from these rows whenever one changes,
so a meeting can be edited at any time and the report follows.
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime
from typing import Any, Dict, Iterable, List, Optional
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead
from app.models.outdoor_visit import OutdoorVisitLog
from app.models.report import ReportStatus
from app.models.user import User, UserRole
from app.repositories.meeting_repo import MeetingActivityRepository
from app.repositories.outdoor_visit_repo import OutdoorVisitRepository
from app.repositories.report_repo import ReportRepository
from app.schemas.outdoor_visit import (
    FairReturnPayload,
    FairStartPayload,
    MeetingCustomer,
    MeetingCustomersResponse,
    MeetingEndPayload,
    MeetingStartPayload,
    OutdoorVisitCreate,
    OutdoorVisitRead,
    OutdoorVisitUpdate,
)

logger = logging.getLogger(__name__)
DHAKA_TZ = ZoneInfo("Asia/Dhaka")

VISIT_TYPES = {"indoor", "client_site", "outdoor", "fair", "team", "mg"}
CUSTOMER_TYPES = {"indoor", "client_site", "outdoor"}
OPEN_STAGES = ("hp", "p", "fup")
HEADCOUNT_FIELDS = ("client_count", "guest_count", "extra_client_count", "extra_guest_count")
DEFAULT_TITLES = {
    "indoor": "Indoor CX Meeting",
    "outdoor": "Outdoor Client Visit",
    "client_site": "Outdoor Client Visit",
    "fair": "Fair Duty",
    "team": "Team Meeting",
    "mg": "Management (MG) Meeting",
}


def get_dhaka_today() -> date:
    return datetime.now(DHAKA_TZ).date()


def get_dhaka_time_str() -> str:
    return datetime.now(DHAKA_TZ).strftime("%I:%M %p")


def parse_time_to_minutes(time_str: str | None) -> Optional[int]:
    if not time_str:
        return None
    cleaned = time_str.strip().upper()
    m = re.match(r"^(\d{1,2}):(\d{2})\s*(AM|PM)?$", cleaned)
    if not m:
        return None
    hours = int(m.group(1))
    minutes = int(m.group(2))
    ampm = m.group(3)
    if ampm == "PM" and hours < 12:
        hours += 12
    elif ampm == "AM" and hours == 12:
        hours = 0
    return hours * 60 + minutes


def calc_duration_minutes(start_str: str | None, end_str: str | None) -> int:
    m1 = parse_time_to_minutes(start_str)
    m2 = parse_time_to_minutes(end_str)
    if m1 is not None and m2 is not None:
        if m2 >= m1:
            return m2 - m1
        return (24 * 60 - m1) + m2
    return 0


def get_slot_for_time_str(time_str: str | None) -> str:
    """
    Map a time ('11:30 AM') to the report slot:
    before 2 PM -> slot_10am_1pm, 2-5 PM -> slot_2pm_5pm, 5 PM on -> slot_5pm_6pm.
    """
    mins = parse_time_to_minutes(time_str)
    hour = mins // 60 if mins is not None else datetime.now(DHAKA_TZ).hour
    if hour < 14:
        return "slot_10am_1pm"
    if hour < 17:
        return "slot_2pm_5pm"
    return "slot_5pm_6pm"


INDOOR_PURPOSES = ("emi", "tb", "new_share")
OUTDOOR_PURPOSES = ("visit", "payment_collection")


def _purpose_for(visit_type: str, lead: Any, wanted: Optional[str]) -> Optional[str]:
    """
    Purpose allowed for this meeting:
    indoor + onboarded -> EMI / TB / New Share (or none);
    outdoor + onboarded -> Visit / Payment Collection (default Visit);
    outdoor + not onboarded -> always Visit; no customer or indoor + not onboarded -> none.
    """
    if not lead:
        return None
    outdoor = visit_type in ("client_site", "outdoor")
    if not lead.is_onboarded:
        return "visit" if outdoor else None
    allowed = OUTDOOR_PURPOSES if outdoor else INDOOR_PURPOSES
    if wanted in allowed:
        return wanted
    return "visit" if outdoor else None


def _is_supervisor(user: User) -> bool:
    return user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)


def _scheduled_duration(start: Optional[str], end: Optional[str]) -> Optional[int]:
    """Minutes between start and end; None when either is missing. End must be after start."""
    if not start or not end:
        return None
    s, e = parse_time_to_minutes(start), parse_time_to_minutes(end)
    if s is None or e is None:
        raise HTTPException(status_code=422, detail="Use times like '11:30 AM'.")
    if e <= s:
        raise HTTPException(status_code=422, detail="End time must be after start time.")
    return e - s


def _to_read(log: OutdoorVisitLog, emp_name: Optional[str], lead: Any = None) -> OutdoorVisitRead:
    return OutdoorVisitRead(
        id=log.id,
        report_id=log.report_id,
        employee_id=log.employee_id,
        employee_name=emp_name,
        visit_date=log.visit_date,
        visit_type=log.visit_type,
        title=log.title,
        departure_time=log.departure_time,
        return_time=log.return_time,
        duration_minutes=log.duration_minutes,
        status=log.status,
        is_present=log.is_present,
        notes=log.notes,
        cancel_reason=log.cancel_reason,
        lead_id=log.lead_id,
        lead_name=lead.name if lead else None,
        lead_phone=lead.phone if lead else None,
        lead_source=lead.source if lead else None,
        lead_status=lead.status if lead else None,
        lead_is_onboarded=bool(lead.is_onboarded) if lead else None,
        purpose=log.purpose,
        client_count=log.client_count,
        guest_count=log.guest_count,
        extra_client_count=log.extra_client_count,
        extra_guest_count=log.extra_guest_count,
        old_client_count=log.old_client_count,
        new_client_count=log.new_client_count,
        created_at=log.created_at,
    )


class OutdoorVisitService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.repo = OutdoorVisitRepository(db)
        self.report_repo = ReportRepository(db)
        self.meeting_repo = MeetingActivityRepository(db)

    # ── helpers ───────────────────────────────────────────────────────────────

    async def _leads_by_id(self, ids: Iterable[Optional[int]]) -> Dict[int, Any]:
        """Name, phone, source, stage of the given customers (plain rows, no relationships)."""
        wanted = {i for i in ids if i}
        if not wanted:
            return {}
        rows = (
            await self.db.execute(
                select(Lead.id, Lead.name, Lead.phone, Lead.source, Lead.status, Lead.is_onboarded)
                .where(Lead.id.in_(wanted))
            )
        ).all()
        return {r.id: r for r in rows}

    async def _read(self, log: OutdoorVisitLog, emp_name: Optional[str]) -> OutdoorVisitRead:
        leads = await self._leads_by_id([log.lead_id])
        return _to_read(log, emp_name, leads.get(log.lead_id) if log.lead_id else None)

    async def _check_lead(self, lead_id: int, employee_id: int) -> Lead:
        lead = await self.db.get(Lead, lead_id)
        if not lead or not lead.is_active:
            raise HTTPException(status_code=404, detail="Customer not found.")
        if employee_id not in (lead.assigned_to_id, lead.delegated_to_id):
            raise HTTPException(status_code=403, detail="This customer is not in this executive's list.")
        return lead

    def _check_can_edit(self, log: OutdoorVisitLog, current_user: User) -> None:
        if not _is_supervisor(current_user) and log.employee_id != current_user.id:
            raise HTTPException(status_code=403, detail="Cannot edit another employee's meeting.")

    async def _check_report_open(self, report_id: Optional[int], current_user: User) -> None:
        if not report_id or _is_supervisor(current_user):
            return
        report = await self.report_repo.get_by_id(report_id, load_employee=False)
        if report and report.status != ReportStatus.DRAFT:
            raise HTTPException(status_code=400, detail="This day's report is submitted and locked.")

    # ── reads ─────────────────────────────────────────────────────────────────

    async def get_logs(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> List[OutdoorVisitRead]:
        is_admin = _is_supervisor(current_user)
        target_emp_id = employee_id if is_admin and employee_id else current_user.id

        if is_admin and not employee_id:
            raw_logs = await self.repo.get_by_date(visit_date)
        else:
            raw_logs = await self.repo.get_by_date_and_employee(visit_date, target_emp_id)

        leads = await self._leads_by_id(l.lead_id for l in raw_logs)
        return [
            _to_read(
                log,
                log.employee.full_name if log.employee else None,
                leads.get(log.lead_id) if log.lead_id else None,
            )
            for log in raw_logs
        ]

    async def get_active_meeting(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> Optional[OutdoorVisitRead]:
        """Check if employee currently has an active meeting or visit in progress."""
        target_emp_id = employee_id if _is_supervisor(current_user) and employee_id else current_user.id
        log = await self.repo.get_active_visit(visit_date, target_emp_id)
        if not log:
            return None
        return await self._read(log, log.employee.full_name if log.employee else None)

    async def get_active_fair(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> Optional[OutdoorVisitRead]:
        target_emp_id = employee_id if _is_supervisor(current_user) and employee_id else current_user.id
        log = await self.repo.get_active_fair_visit(visit_date, target_emp_id)
        if not log:
            return None
        return await self._read(log, log.employee.full_name if log.employee else None)

    async def list_customers(
        self,
        current_user: User,
        employee_id: Optional[int],
        onboarded: bool,
        source: Optional[str],
        status: Optional[str],
        search: Optional[str],
        limit: int = 300,
    ) -> MeetingCustomersResponse:
        """
        The executive's customers to pick a meeting from.
        Not onboarded: only open stages (HP, P, FUP). Onboarded: all of them.
        """
        target = employee_id if _is_supervisor(current_user) and employee_id else current_user.id
        base = [
            Lead.is_active == True,  # noqa: E712
            Lead.is_onboarded == onboarded,
            or_(Lead.assigned_to_id == target, Lead.delegated_to_id == target),
        ]
        if not onboarded:
            base.append(Lead.status.in_(OPEN_STAGES))

        # pill counts: per source and stage, before source/stage/search filters
        counts: Dict[str, Dict[str, int]] = {}
        for src, st, n in (
            await self.db.execute(
                select(Lead.source, Lead.status, func.count()).where(*base).group_by(Lead.source, Lead.status)
            )
        ).all():
            bucket = counts.setdefault(src, {"hp": 0, "p": 0, "fup": 0, "total": 0})
            bucket[st] = bucket.get(st, 0) + n
            bucket["total"] += n

        filters = list(base)
        if source and source != "all":
            filters.append(Lead.source == source)
        if status and status != "all":
            filters.append(Lead.status == status)
        if search and search.strip():
            q = f"%{search.strip()}%"
            filters.append(or_(Lead.name.ilike(q), Lead.phone.ilike(q)))

        total = (await self.db.execute(select(func.count()).select_from(Lead).where(*filters))).scalar_one()
        last_meeting = (
            select(OutdoorVisitLog.lead_id, func.max(OutdoorVisitLog.visit_date).label("last"))
            .where(OutdoorVisitLog.lead_id.isnot(None), OutdoorVisitLog.status != "cancelled")
            .group_by(OutdoorVisitLog.lead_id)
            .subquery()
        )
        rows = (
            await self.db.execute(
                select(
                    Lead.id, Lead.name, Lead.phone, Lead.source, Lead.status,
                    Lead.is_onboarded, Lead.onboarded_at, last_meeting.c.last,
                )
                .outerjoin(last_meeting, last_meeting.c.lead_id == Lead.id)
                .where(*filters)
                .order_by(
                    (Lead.onboarded_at.desc()) if onboarded else Lead.status.asc(),
                    Lead.name.asc(),
                )
                .limit(limit)
            )
        ).all()
        if not onboarded:
            order = {s: i for i, s in enumerate(OPEN_STAGES)}
            rows = sorted(rows, key=lambda r: (order.get(r.status, 9), r.name.lower()))
        items = [
            MeetingCustomer(
                id=r.id, name=r.name, phone=r.phone, source=r.source, status=r.status,
                is_onboarded=bool(r.is_onboarded), onboarded_at=r.onboarded_at, last_meeting_date=r.last,
            )
            for r in rows
        ]
        return MeetingCustomersResponse(items=items, total=total, counts=counts)

    # ── live start / end (kept for fair duty and older screens) ──────────────

    async def start_meeting(
        self, payload: MeetingStartPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Record start of an active meeting or visit."""
        target_emp_id = payload.employee_id if _is_supervisor(current_user) and payload.employee_id else current_user.id
        target_date = payload.visit_date or get_dhaka_today()

        existing = await self.repo.get_active_visit(target_date, target_emp_id)
        if existing:
            v_title = existing.title or existing.visit_type
            raise HTTPException(
                status_code=400,
                detail=f"Employee already has an active meeting in progress: '{v_title}' (started at {existing.departure_time}). Please end it first.",
            )

        report = await self.report_repo.get_or_create(target_emp_id, target_date)
        log = await self.repo.create({
            "report_id": report.id,
            "employee_id": target_emp_id,
            "visit_date": target_date,
            "visit_type": payload.visit_type,
            "title": payload.title or DEFAULT_TITLES.get(payload.visit_type, "Meeting"),
            "departure_time": payload.departure_time or get_dhaka_time_str(),
            "return_time": None,
            "duration_minutes": 0,
            "status": "in_progress",
            "is_present": payload.visit_type not in ("fair", "outdoor", "client_site"),
            "notes": payload.notes,
        })
        return _to_read(log, current_user.full_name)

    async def end_meeting(
        self, payload: MeetingEndPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Mark end of meeting, calculate duration, and sync to report entries."""
        if payload.log_id:
            log = await self.repo.get_by_id(payload.log_id)
        else:
            log = await self.repo.get_active_visit(get_dhaka_today(), current_user.id)
        if not log:
            raise HTTPException(status_code=404, detail="No active meeting found to end.")
        self._check_can_edit(log, current_user)

        return_time = payload.return_time or get_dhaka_time_str()
        duration = calc_duration_minutes(log.departure_time, return_time)
        if duration <= 0 and log.departure_time:
            duration = 1  # Minimum 1 minute

        notes = log.notes
        if payload.notes:
            notes = f"{notes}\n{payload.notes}".strip() if notes else payload.notes

        updated = await self.repo.update(log, {
            "return_time": return_time,
            "duration_minutes": duration,
            "status": "completed",
            "is_present": True,
            "notes": notes,
        })
        if updated.report_id:
            await self._sync_meeting_activity_totals(updated.report_id)
        emp_name = updated.employee.full_name if updated.employee else current_user.full_name
        return await self._read(updated, emp_name)

    async def start_fair(
        self, payload: FairStartPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Record departure to a real estate fair or stall."""
        return await self.start_meeting(
            MeetingStartPayload(
                visit_date=payload.visit_date,
                visit_type="fair",
                title=payload.title or "Fair Duty",
                departure_time=payload.departure_time,
                notes=payload.notes,
                employee_id=payload.employee_id,
            ),
            current_user,
        )

    async def return_fair(
        self, payload: FairReturnPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Mark return from fair and set presence to Present."""
        return await self.end_meeting(
            MeetingEndPayload(log_id=payload.log_id, return_time=payload.return_time, notes=payload.notes),
            current_user,
        )

    # ── create / edit / delete ────────────────────────────────────────────────

    async def create_log(
        self, payload: OutdoorVisitCreate, current_user: User
    ) -> OutdoorVisitRead:
        """Save a meeting with its date and start/end time (customer meeting or other duty)."""
        target_emp_id = payload.employee_id if _is_supervisor(current_user) and payload.employee_id else current_user.id
        target_date = payload.visit_date or get_dhaka_today()
        if payload.visit_type not in VISIT_TYPES:
            raise HTTPException(status_code=422, detail="Unknown meeting type.")

        lead = None
        if payload.lead_id:
            if payload.visit_type not in CUSTOMER_TYPES:
                raise HTTPException(status_code=422, detail="Only indoor and outdoor meetings have a customer.")
            lead = await self._check_lead(payload.lead_id, target_emp_id)

        report = await self.report_repo.get_or_create(target_emp_id, target_date)
        await self._check_report_open(report.id, current_user)

        duration = _scheduled_duration(payload.departure_time, payload.return_time)
        if duration is None:
            duration = payload.duration_minutes or 0

        indoor = payload.visit_type == "indoor"
        log = await self.repo.create({
            "report_id": report.id,
            "employee_id": target_emp_id,
            "visit_date": target_date,
            "visit_type": payload.visit_type,
            "title": (payload.title or "").strip() or (lead.name if lead else DEFAULT_TITLES.get(payload.visit_type, "Meeting")),
            "departure_time": payload.departure_time,
            "return_time": payload.return_time,
            "duration_minutes": duration,
            "status": payload.status or "completed",
            "is_present": payload.is_present if payload.is_present is not None else True,
            "notes": payload.notes,
            "lead_id": lead.id if lead else None,
            "purpose": _purpose_for(payload.visit_type, lead, payload.purpose),
            **{f: getattr(payload, f) if indoor else None for f in HEADCOUNT_FIELDS},
        })

        await self._sync_meeting_activity_totals(report.id)
        return _to_read(log, current_user.full_name if target_emp_id == current_user.id else None, lead)

    async def update_log(
        self, log_id: int, payload: OutdoorVisitUpdate, current_user: User
    ) -> OutdoorVisitRead:
        """Edit a meeting at any time: date, times, type, customer, purpose, headcount, stage."""
        log = await self.repo.get_by_id(log_id)
        if not log:
            raise HTTPException(status_code=404, detail="Meeting not found.")
        self._check_can_edit(log, current_user)
        await self._check_report_open(log.report_id, current_user)

        sent = payload.model_fields_set
        changes: Dict[str, Any] = {}

        visit_type = payload.visit_type if "visit_type" in sent and payload.visit_type else log.visit_type
        if visit_type not in VISIT_TYPES:
            raise HTTPException(status_code=422, detail="Unknown meeting type.")
        changes["visit_type"] = visit_type

        lead_id = payload.lead_id if "lead_id" in sent else log.lead_id
        if visit_type not in CUSTOMER_TYPES:
            lead_id = None
        lead = await self._check_lead(lead_id, log.employee_id) if lead_id and lead_id != log.lead_id else (
            await self.db.get(Lead, lead_id) if lead_id else None
        )
        changes["lead_id"] = lead.id if lead else None

        for f in ("title", "notes"):
            if f in sent:
                changes[f] = (getattr(payload, f) or "").strip() or None
        if "title" in changes and not changes["title"]:
            changes["title"] = lead.name if lead else DEFAULT_TITLES.get(visit_type, "Meeting")

        start = payload.departure_time if "departure_time" in sent else log.departure_time
        end = payload.return_time if "return_time" in sent else log.return_time
        if "departure_time" in sent or "return_time" in sent:
            duration = _scheduled_duration(start, end)
            changes.update({"departure_time": start, "return_time": end})
            if duration is not None:
                changes["duration_minutes"] = duration
                if log.status != "cancelled":
                    changes.update({"status": "completed", "is_present": True})

        changes["purpose"] = _purpose_for(visit_type, lead, payload.purpose if "purpose" in sent else log.purpose)

        if visit_type == "indoor":
            for f in HEADCOUNT_FIELDS:
                if f in sent:
                    changes[f] = getattr(payload, f)
        else:
            changes.update({f: None for f in HEADCOUNT_FIELDS})

        old_report_id = log.report_id
        if "visit_date" in sent and payload.visit_date and payload.visit_date != log.visit_date:
            new_report = await self.report_repo.get_or_create(log.employee_id, payload.visit_date)
            await self._check_report_open(new_report.id, current_user)
            changes.update({"visit_date": payload.visit_date, "report_id": new_report.id})

        if payload.status == "cancelled":
            changes.update({"status": "cancelled", "cancel_reason": (payload.cancel_reason or "").strip() or None})
        elif payload.status == "completed" and log.status == "cancelled":
            if not (start and end):
                raise HTTPException(status_code=422, detail="Set a start and end time to restore this meeting.")
            changes.update({"status": "completed", "is_present": True, "cancel_reason": None})

        if payload.lead_status and lead and not lead.is_onboarded:
            lead.status = payload.lead_status

        updated = await self.repo.update(log, changes)

        for rid in {old_report_id, updated.report_id} - {None}:
            await self._sync_meeting_activity_totals(rid)
        return await self._read(updated, updated.employee.full_name if updated.employee else None)

    async def delete_log(self, log_id: int, current_user: User) -> bool:
        log = await self.repo.get_by_id(log_id)
        if not log:
            return False
        if not _is_supervisor(current_user) and log.employee_id != current_user.id:
            raise HTTPException(status_code=403, detail="Cannot delete this record.")
        await self._check_report_open(log.report_id, current_user)
        report_id = log.report_id
        res = await self.repo.delete(log_id)
        if report_id:
            await self._sync_meeting_activity_totals(report_id)
        return res

    # ── report slots ──────────────────────────────────────────────────────────

    async def _sync_meeting_activity_totals(self, report_id: int) -> None:
        """
        Recalculate the day's meeting slots from the meeting logs, so editing or deleting a
        meeting moves the report with it. "Till Today" values typed on the sheet are kept.
        """
        try:
            report = await self.report_repo.get_by_id(report_id)
            if not report:
                return

            logs = await self.repo.get_by_date_and_employee(report.report_date, report.employee_id)
            counted = [
                l for l in logs
                if l.status != "cancelled" and (l.status == "completed" or (l.duration_minutes or 0) > 0)
            ]

            slots = ("slot_10am_1pm", "slot_2pm_5pm", "slot_5pm_6pm")
            acc: Dict[str, Dict[str, int]] = {
                k: {s: 0 for s in slots}
                for k in (
                    "outdoor_visit_count", "outdoor_time_minutes", "indoor_cx_count",
                    "indoor_cx_time_minutes", "team_meeting_time_minutes", "mg_time_minutes",
                    "fair_time_minutes",
                )
            }
            for l in counted:
                vtype = (l.visit_type or "").lower()
                slot = get_slot_for_time_str(l.departure_time or l.return_time)
                dur = l.duration_minutes or 0
                if vtype in ("outdoor", "client_site"):
                    acc["outdoor_visit_count"][slot] += 1
                    acc["outdoor_time_minutes"][slot] += dur
                elif vtype == "fair":
                    # fair duty is its own row, not an outdoor customer visit
                    acc["fair_time_minutes"][slot] += dur
                elif vtype in ("indoor", "indoor_cx"):
                    acc["indoor_cx_count"][slot] += 1
                    acc["indoor_cx_time_minutes"][slot] += dur
                elif vtype in ("team", "team_meeting"):
                    acc["team_meeting_time_minutes"][slot] += dur
                elif vtype in ("mg", "management"):
                    acc["mg_time_minutes"][slot] += dur

            existing = {e.activity_type: e for e in await self.meeting_repo.get_by_report(report_id)}
            new_entries = []
            for act_type, vals in acc.items():
                prev = existing.pop(act_type, None)
                total = sum(vals.values())
                till = prev.till_today_value if prev else None
                if total == 0 and till is None and prev is None:
                    continue
                new_entries.append({
                    "activity_type": act_type,
                    "till_today_value": till,
                    **{s: (vals[s] or None) for s in slots},
                    "total_count": total if "count" in act_type else None,
                    "total_duration_minutes": total if "minutes" in act_type else None,
                    "notes": prev.notes if prev else None,
                })
            # keep any other activity rows as they were
            for prev in existing.values():
                new_entries.append({
                    "activity_type": prev.activity_type,
                    "till_today_value": prev.till_today_value,
                    "slot_10am_1pm": prev.slot_10am_1pm,
                    "slot_2pm_5pm": prev.slot_2pm_5pm,
                    "slot_5pm_6pm": prev.slot_5pm_6pm,
                    "total_count": prev.total_count,
                    "total_duration_minutes": prev.total_duration_minutes,
                    "notes": prev.notes,
                })
            await self.meeting_repo.upsert_entries(report_id, new_entries)
        except Exception as e:
            logger.warning("Error syncing meeting logs to report %s: %s", report_id, e)
