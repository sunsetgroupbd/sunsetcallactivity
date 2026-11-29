"""OutdoorVisitService — business logic for outdoor visits and real estate fair logs."""
from __future__ import annotations

import logging
import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Sequence
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.outdoor_visit import OutdoorVisitLog
from app.models.report import DailyActivityReport, ReportStatus
from app.models.user import User, UserRole
from app.repositories.outdoor_visit_repo import OutdoorVisitRepository
from app.repositories.report_repo import ReportRepository
from app.repositories.meeting_repo import MeetingActivityRepository
from app.schemas.outdoor_visit import (
    FairReturnPayload,
    FairStartPayload,
    MeetingEndPayload,
    MeetingStartPayload,
    OutdoorVisitCreate,
    OutdoorVisitRead,
)

logger = logging.getLogger(__name__)
DHAKA_TZ = ZoneInfo("Asia/Dhaka")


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
        else:
            return (24 * 60 - m1) + m2
    return 0


def get_slot_for_time_str(time_str: str | None) -> str:
    """
    Map time string (e.g. '11:30 AM', '03:15 PM') to slot field name:
    - 10:00 AM - 1:59 PM: slot_10am_1pm
    - 2:00 PM - 4:59 PM: slot_2pm_5pm
    - 5:00 PM+: slot_5pm_6pm
    """
    mins = parse_time_to_minutes(time_str)
    if mins is None:
        now_hour = datetime.now(DHAKA_TZ).hour
        if now_hour < 14:
            return "slot_10am_1pm"
        elif now_hour < 17:
            return "slot_2pm_5pm"
        else:
            return "slot_5pm_6pm"
    hour = mins // 60
    if hour < 14:
        return "slot_10am_1pm"
    elif hour < 17:
        return "slot_2pm_5pm"
    else:
        return "slot_5pm_6pm"


class OutdoorVisitService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.repo = OutdoorVisitRepository(db)
        self.report_repo = ReportRepository(db)
        self.meeting_repo = MeetingActivityRepository(db)

    async def get_logs(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> List[OutdoorVisitRead]:
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = employee_id if is_admin and employee_id else current_user.id

        if is_admin and not employee_id:
            raw_logs = await self.repo.get_by_date(visit_date)
        else:
            raw_logs = await self.repo.get_by_date_and_employee(visit_date, target_emp_id)

        items = []
        for log in raw_logs:
            emp_name = log.employee.full_name if log.employee else None
            items.append(
                OutdoorVisitRead(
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
                    created_at=log.created_at,
                )
            )
        return items

    async def get_active_meeting(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> Optional[OutdoorVisitRead]:
        """Check if employee currently has an active meeting or visit in progress."""
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = employee_id if is_admin and employee_id else current_user.id

        log = await self.repo.get_active_visit(visit_date, target_emp_id)
        if not log:
            return None
        emp_name = log.employee.full_name if log.employee else None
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
            created_at=log.created_at,
        )

    async def start_meeting(
        self, payload: MeetingStartPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Record start of an active meeting or visit."""
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = payload.employee_id if is_admin and payload.employee_id else current_user.id
        target_date = payload.visit_date or get_dhaka_today()

        existing = await self.repo.get_active_visit(target_date, target_emp_id)
        if existing:
            v_title = existing.title or existing.visit_type
            raise HTTPException(
                status_code=400,
                detail=f"Employee already has an active meeting in progress: '{v_title}' (started at {existing.departure_time}). Please end it first.",
            )

        report = await self.report_repo.get_or_create(target_emp_id, target_date)
        departure_time = payload.departure_time or get_dhaka_time_str()

        default_titles = {
            "indoor": "Indoor CX Meeting",
            "outdoor": "Outdoor Client Visit",
            "client_site": "Outdoor Client Visit",
            "fair": "Fair Duty",
            "team": "Team Meeting",
            "mg": "Management (MG) Meeting",
        }
        title = payload.title or default_titles.get(payload.visit_type, "Meeting")

        create_data: Dict[str, Any] = {
            "report_id": report.id,
            "employee_id": target_emp_id,
            "visit_date": target_date,
            "visit_type": payload.visit_type,
            "title": title,
            "departure_time": departure_time,
            "return_time": None,
            "duration_minutes": 0,
            "status": "in_progress",
            "is_present": False if payload.visit_type in ("fair", "outdoor", "client_site") else True,
            "notes": payload.notes,
        }
        log = await self.repo.create(create_data)
        emp_name = current_user.full_name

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
            created_at=log.created_at,
        )

    async def end_meeting(
        self, payload: MeetingEndPayload, current_user: User
    ) -> OutdoorVisitRead:
        """Mark end of meeting, calculate duration, and sync to report entries."""
        log = None
        if payload.log_id:
            log = await self.repo.get_by_id(payload.log_id)
        else:
            log = await self.repo.get_active_visit(get_dhaka_today(), current_user.id)

        if not log:
            raise HTTPException(
                status_code=404, detail="No active meeting found to end."
            )

        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        if not is_admin and log.employee_id != current_user.id:
            raise HTTPException(status_code=403, detail="Cannot edit another employee's meeting.")

        return_time = payload.return_time or get_dhaka_time_str()
        duration = calc_duration_minutes(log.departure_time, return_time)
        if duration <= 0 and log.departure_time:
            duration = 1  # Minimum 1 minute

        notes = log.notes
        if payload.notes:
            notes = f"{notes}\n{payload.notes}".strip() if notes else payload.notes

        update_data: Dict[str, Any] = {
            "return_time": return_time,
            "duration_minutes": duration,
            "status": "completed",
            "is_present": True,
            "notes": notes,
        }
        updated = await self.repo.update(log, update_data)

        if updated.report_id:
            await self._sync_meeting_activity_totals(updated.report_id)

        emp_name = updated.employee.full_name if updated.employee else current_user.full_name
        return OutdoorVisitRead(
            id=updated.id,
            report_id=updated.report_id,
            employee_id=updated.employee_id,
            employee_name=emp_name,
            visit_date=updated.visit_date,
            visit_type=updated.visit_type,
            title=updated.title,
            departure_time=updated.departure_time,
            return_time=updated.return_time,
            duration_minutes=updated.duration_minutes,
            status=updated.status,
            is_present=updated.is_present,
            notes=updated.notes,
            created_at=updated.created_at,
        )

    async def get_active_fair(
        self,
        visit_date: date,
        employee_id: Optional[int],
        current_user: User,
    ) -> Optional[OutdoorVisitRead]:
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = employee_id if is_admin and employee_id else current_user.id

        log = await self.repo.get_active_fair_visit(visit_date, target_emp_id)
        if not log:
            return None
        emp_name = log.employee.full_name if log.employee else None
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
            created_at=log.created_at,
        )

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
            MeetingEndPayload(
                log_id=payload.log_id,
                return_time=payload.return_time,
                notes=payload.notes,
            ),
            current_user,
        )

    async def create_log(
        self, payload: OutdoorVisitCreate, current_user: User
    ) -> OutdoorVisitRead:
        """Create manual or past outdoor/fair visit record."""
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        target_emp_id = payload.employee_id if is_admin and payload.employee_id else current_user.id
        target_date = payload.visit_date or get_dhaka_today()

        report = await self.report_repo.get_or_create(target_emp_id, target_date)

        # Calculate duration if departure & return times are provided
        duration = payload.duration_minutes or 0
        if duration == 0 and payload.departure_time and payload.return_time:
            duration = calc_duration_minutes(payload.departure_time, payload.return_time)

        create_data: Dict[str, Any] = {
            "report_id": report.id,
            "employee_id": target_emp_id,
            "visit_date": target_date,
            "visit_type": payload.visit_type,
            "title": payload.title or ("Fair Visit" if payload.visit_type == "fair" else "Client Visit"),
            "departure_time": payload.departure_time,
            "return_time": payload.return_time,
            "duration_minutes": duration,
            "status": payload.status or "completed",
            "is_present": payload.is_present if payload.is_present is not None else True,
            "notes": payload.notes,
        }
        log = await self.repo.create(create_data)

        await self._sync_meeting_activity_totals(report.id)

        emp_name = current_user.full_name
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
            created_at=log.created_at,
        )

    async def delete_log(self, log_id: int, current_user: User) -> bool:
        log = await self.repo.get_by_id(log_id)
        if not log:
            return False
        is_admin = current_user.role in (UserRole.ADMIN, UserRole.SUB_ADMIN)
        if not is_admin and log.employee_id != current_user.id:
            raise HTTPException(status_code=403, detail="Cannot delete this record.")
        report_id = log.report_id
        res = await self.repo.delete(log_id)
        if report_id:
            await self._sync_meeting_activity_totals(report_id)
        return res

    async def _sync_meeting_activity_totals(self, report_id: int) -> None:
        """
        Aggregate all completed visit/meeting logs for this report and reflect in meeting_activity_entries
        so that daily report summaries, hours, and target call credits stay 100% in sync.
        """
        try:
            report = await self.report_repo.get_by_id(report_id)
            if not report:
                return

            logs = await self.repo.get_by_date_and_employee(report.report_date, report.employee_id)
            completed_logs = [
                l for l in logs
                if l.status == "completed" or (l.duration_minutes and l.duration_minutes > 0)
            ]

            current_entries = await self.meeting_repo.get_by_report(report_id)
            entry_map = {e.activity_type: e for e in current_entries}

            accumulators: Dict[str, Dict[str, int]] = {
                "outdoor_visit_count": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
                "outdoor_time_minutes": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
                "indoor_cx_count": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
                "indoor_cx_time_minutes": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
                "team_meeting_time_minutes": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
                "mg_time_minutes": {"slot_10am_1pm": 0, "slot_2pm_5pm": 0, "slot_5pm_6pm": 0},
            }

            for l in completed_logs:
                vtype = (l.visit_type or "").lower()
                slot = get_slot_for_time_str(l.departure_time or l.return_time)
                dur = l.duration_minutes or 0

                if vtype in ("outdoor", "client_site", "fair"):
                    accumulators["outdoor_visit_count"][slot] += 1
                    accumulators["outdoor_time_minutes"][slot] += dur
                elif vtype in ("indoor", "indoor_cx"):
                    accumulators["indoor_cx_count"][slot] += 1
                    accumulators["indoor_cx_time_minutes"][slot] += dur
                elif vtype in ("team", "team_meeting"):
                    accumulators["team_meeting_time_minutes"][slot] += dur
                elif vtype in ("mg", "management"):
                    accumulators["mg_time_minutes"][slot] += dur

            new_entries = []
            for act_type, slots in accumulators.items():
                existing = entry_map.get(act_type)

                s10 = max((existing.slot_10am_1pm or 0) if existing else 0, slots["slot_10am_1pm"])
                s2 = max((existing.slot_2pm_5pm or 0) if existing else 0, slots["slot_2pm_5pm"])
                s5 = max((existing.slot_5pm_6pm or 0) if existing else 0, slots["slot_5pm_6pm"])

                total = s10 + s2 + s5

                if total > 0 or existing is not None:
                    new_entries.append({
                        "activity_type": act_type,
                        "slot_10am_1pm": s10 if s10 > 0 else (existing.slot_10am_1pm if existing else None),
                        "slot_2pm_5pm": s2 if s2 > 0 else (existing.slot_2pm_5pm if existing else None),
                        "slot_5pm_6pm": s5 if s5 > 0 else (existing.slot_5pm_6pm if existing else None),
                        "total_count": total if "count" in act_type else None,
                        "total_duration_minutes": total if "time" in act_type or "minute" in act_type else None,
                    })

            if new_entries:
                await self.meeting_repo.upsert_entries(report_id, new_entries)
        except Exception as e:
            logger.warning("Error syncing outdoor/meeting totals to meeting entries: %s", e)
