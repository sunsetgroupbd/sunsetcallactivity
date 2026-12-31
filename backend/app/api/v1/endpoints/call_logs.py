"""Admin Call Logs: every dialed call with its recorded duration — Admin & Sub-Admin only."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_admin
from app.db.session import get_db
from app.models.user import User
from app.schemas.call_log_report import CallLogListResponse
from app.services.call_log_service import CallLogService

router = APIRouter(prefix="/call-logs", tags=["Call Logs"])


@router.get("", response_model=CallLogListResponse)
async def list_call_logs(
    date_from: Optional[date] = Query(None, description="Dhaka date; default today"),
    date_to: Optional[date] = Query(None, description="Dhaka date; default = date_from"),
    employee_id: Optional[int] = Query(None, description="Caller; omit for all"),
    status: Optional[str] = Query(None, pattern="^(hp|p|fup|ni|nr)$", description="Stage after the call"),
    connected: Optional[str] = Query(None, pattern="^(yes|no)$", description="yes = any stage but NR, no = NR"),
    hours: str = Query("all", pattern="^(all|office)$", description="office = calls from 10 AM to 7 PM only"),
    min_sec: Optional[int] = Query(None, ge=0, description="Duration at least this many seconds"),
    max_sec: Optional[int] = Query(None, ge=0, description="Duration under this many seconds"),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    d_from = date_from or today
    d_to = date_to or d_from
    if abs((d_to - d_from).days) > 92:
        raise HTTPException(status_code=422, detail="Date range can be at most 3 months")
    return await CallLogService(db).list_calls(
        d_from,
        d_to,
        employee_id,
        status=status,
        connected=None if connected is None else connected == "yes",
        office_only=hours == "office",
        min_sec=min_sec,
        max_sec=max_sec,
    )
