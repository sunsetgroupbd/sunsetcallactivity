"""List lead call logs (with the duration recorded at call time) for the admin Call Logs page."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead, LeadCallLog
from app.models.user import User
from app.schemas.call_log_report import (
    CallLogEmployeeSummary,
    CallLogItem,
    CallLogListResponse,
    CallLogSummary,
)
from app.services.app_activity_service import in_office_hours

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
MAX_ROWS = 2000
STAGES = ("hp", "p", "fup", "ni", "nr")
# Lead handovers write an audit line into the call log; it is not a dial
_NOT_A_DIAL = "[Lead Handover]%"


def _utc_bounds(date_from: date, date_to: date) -> tuple[datetime, datetime]:
    """Dhaka calendar days [date_from, date_to] as a UTC half-open range."""
    start = datetime.combine(date_from, time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    return start, end


class CallLogService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_calls(
        self,
        date_from: date,
        date_to: date,
        employee_id: Optional[int] = None,
        status: Optional[str] = None,
        connected: Optional[bool] = None,
        office_only: bool = False,
        min_sec: Optional[int] = None,
        max_sec: Optional[int] = None,
    ) -> CallLogListResponse:
        if date_from > date_to:
            date_from, date_to = date_to, date_from
        start, end = _utc_bounds(date_from, date_to)

        L, C, U = LeadCallLog, Lead, User
        dur = func.coalesce(L.call_duration_seconds, 0)
        conds = [
            L.called_at >= start,
            L.called_at < end,
            or_(L.notes.is_(None), ~L.notes.like(_NOT_A_DIAL)),
        ]
        if employee_id:
            conds.append(L.caller_id == employee_id)
        if status:
            conds.append(L.to_status == status)
        if connected is True:
            conds.append(L.to_status != "nr")
        elif connected is False:
            conds.append(L.to_status == "nr")
        if min_sec is not None:
            conds.append(dur >= min_sec)
        if max_sec is not None:
            conds.append(dur < max_sec)

        # ── Totals: every matching call, one light query (no lead join) ──
        summary = CallLogSummary()
        per: dict[int, CallLogEmployeeSummary] = {}
        names = {
            uid: name
            for uid, name in (
                await self.db.execute(
                    select(U.id, U.full_name).where(U.id.in_(select(L.caller_id).where(*conds).distinct()))
                )
            ).all()
        }
        for caller_id, to_status, secs, called_at in (
            await self.db.execute(select(L.caller_id, L.to_status, dur, L.called_at).where(*conds))
        ).all():
            if office_only and not in_office_hours(called_at):
                continue
            e = per.get(caller_id)
            if e is None:
                e = per[caller_id] = CallLogEmployeeSummary(
                    employee_id=caller_id, employee_name=names.get(caller_id) or f"#{caller_id}"
                )
            secs = int(secs or 0)
            e.dials += 1
            e.talk_seconds += secs
            if to_status == "nr":
                e.nr += 1
            else:
                e.connected += 1
            if to_status in STAGES and to_status != "nr":
                setattr(e, to_status, getattr(e, to_status) + 1)
        for e in per.values():
            summary.calls += e.dials
            summary.total_seconds += e.talk_seconds
            summary.connected += e.connected
            summary.nr += e.nr
        summary.avg_seconds = round(summary.total_seconds / summary.calls) if summary.calls else 0

        # ── The list: newest first, at most MAX_ROWS ──
        stmt = (
            select(
                L.id, L.called_at, L.caller_id, U.full_name, L.lead_id, C.name, C.phone,
                L.from_status, L.to_status, L.call_duration_seconds, L.notes,
            )
            .join(C, C.id == L.lead_id)
            .join(U, U.id == L.caller_id)
            .where(*conds)
            .order_by(L.called_at.desc(), L.id.desc())
        )
        if not office_only:
            stmt = stmt.limit(MAX_ROWS + 1)
        rows = (await self.db.execute(stmt)).all()
        if office_only:
            rows = [r for r in rows if in_office_hours(r[1])]
        truncated = len(rows) > MAX_ROWS
        rows = rows[:MAX_ROWS]

        items = [
            CallLogItem(
                id=r[0],
                called_at=r[1] if r[1].tzinfo else r[1].replace(tzinfo=timezone.utc),
                caller_id=r[2],
                caller_name=r[3] or f"#{r[2]}",
                lead_id=r[4],
                lead_name=r[5] or "",
                lead_phone=r[6] or "",
                from_status=r[7],
                to_status=r[8],
                call_duration_seconds=r[9],
                notes=r[10],
            )
            for r in rows
        ]
        return CallLogListResponse(
            date_from=date_from,
            date_to=date_to,
            summary=summary,
            by_employee=sorted(per.values(), key=lambda e: (-e.dials, e.employee_name.lower())),
            items=items,
            truncated=truncated,
        )
