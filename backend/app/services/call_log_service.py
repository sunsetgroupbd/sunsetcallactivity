"""List lead call logs (with the duration recorded at call time) for the admin Call Logs page."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead, LeadCallLog
from app.models.user import User
from app.schemas.call_log_report import CallLogItem, CallLogListResponse, CallLogSummary

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
MAX_ROWS = 2000


def _utc_bounds(date_from: date, date_to: date) -> tuple[datetime, datetime]:
    """Dhaka calendar days [date_from, date_to] as a UTC half-open range."""
    start = datetime.combine(date_from, time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    return start, end


class CallLogService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_calls(
        self, date_from: date, date_to: date, employee_id: Optional[int] = None
    ) -> CallLogListResponse:
        if date_from > date_to:
            date_from, date_to = date_to, date_from
        start, end = _utc_bounds(date_from, date_to)

        L, C, U = LeadCallLog, Lead, User
        stmt = (
            select(
                L.id, L.called_at, L.caller_id, U.full_name, L.lead_id, C.name, C.phone,
                L.from_status, L.to_status, L.call_duration_seconds, L.notes,
            )
            .join(C, C.id == L.lead_id)
            .join(U, U.id == L.caller_id)
            .where(L.called_at >= start, L.called_at < end)
            .order_by(L.called_at.desc(), L.id.desc())
            .limit(MAX_ROWS + 1)
        )
        if employee_id:
            stmt = stmt.where(L.caller_id == employee_id)

        rows = (await self.db.execute(stmt)).all()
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
        total = sum(i.call_duration_seconds or 0 for i in items)
        return CallLogListResponse(
            date_from=date_from,
            date_to=date_to,
            summary=CallLogSummary(
                calls=len(items),
                total_seconds=total,
                avg_seconds=round(total / len(items)) if items else 0,
            ),
            items=items,
            truncated=truncated,
        )
