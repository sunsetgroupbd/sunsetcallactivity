"""Sunset Android app upload (X-App-Key) and the App Call Report (Admin & Sub-Admin)."""
from __future__ import annotations

import hmac
from datetime import date, datetime
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.permissions import require_admin
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.app_activity import (
    AppCallListResponse,
    AppCallSyncRequest,
    AppCallSyncResponse,
    AppDeviceInfo,
    AppPingResponse,
    AppReportResponse,
    AppUsageListResponse,
    AppUsageSyncRequest,
    AppUsageSyncResponse,
)
from app.services.app_activity_service import AppActivityService, normalize_sim

router = APIRouter(prefix="/app-activity", tags=["Sunset App"])


async def require_app_key(x_app_key: Optional[str] = Header(None, alias="X-App-Key")) -> None:
    expected = settings.MOBILE_APP_KEY
    if not expected:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="App upload is not enabled")
    if not x_app_key or not hmac.compare_digest(x_app_key.encode(), expected.encode()):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid app key")


def _sim(raw: str) -> str:
    sim = normalize_sim(raw)
    if not sim:
        raise HTTPException(status_code=422, detail="sim_number must have at least 10 digits")
    return sim


# ── App → backend ────────────────────────────────────────────────────────────

@router.post("/ping", response_model=AppPingResponse, dependencies=[Depends(require_app_key)])
async def ping(info: AppDeviceInfo, db: AsyncSession = Depends(get_db)):
    """Check the connection, report permissions, and see which employee this SIM matches."""
    return await AppActivityService(db).ping(info, _sim(info.sim_number))


@router.post("/calls/sync", response_model=AppCallSyncResponse, dependencies=[Depends(require_app_key)])
async def sync_calls(req: AppCallSyncRequest, db: AsyncSession = Depends(get_db)):
    """Upload up to 500 calls. Safe to retry: a call already received is reported as duplicate."""
    return await AppActivityService(db).sync_calls(req, _sim(req.sim_number))


@router.post("/usage/sync", response_model=AppUsageSyncResponse, dependencies=[Depends(require_app_key)])
async def sync_usage(req: AppUsageSyncRequest, db: AsyncSession = Depends(get_db)):
    """Upload per-app foreground time per day. A newer value for the same day and app replaces the old one."""
    return await AppActivityService(db).sync_usage(req, _sim(req.sim_number))


# ── Report (Admin & Sub-Admin) ───────────────────────────────────────────────

def _range(date_from: Optional[date], date_to: Optional[date]) -> tuple[date, date]:
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    d_from = date_from or today
    d_to = date_to or d_from
    if abs((d_to - d_from).days) > 92:
        raise HTTPException(status_code=422, detail="Date range can be at most 3 months")
    return d_from, d_to


@router.get("/report", response_model=AppReportResponse)
async def report(
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    hours: str = Query("all", pattern="^(all|office)$"),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """hours=office counts only calls that started in office hours (10:00-19:00 Dhaka time)."""
    return await AppActivityService(db).report(*_range(date_from, date_to), office_only=hours == "office")


@router.get("/calls", response_model=AppCallListResponse)
async def calls(
    sim_number: str = Query(...),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    call_type: Optional[str] = Query(None, pattern="^(outgoing|incoming|missed|rejected)$"),
    hours: str = Query("all", pattern="^(all|office)$"),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    d_from, d_to = _range(date_from, date_to)
    return await AppActivityService(db).list_calls(
        _sim(sim_number), d_from, d_to, call_type, office_only=hours == "office"
    )


@router.delete("/data")
async def delete_data(
    sim_number: str = Query(...),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Delete all app data (calls, usage, device status) of one SIM number. Admin only, not Sub Admin."""
    if current_user.role != UserRole.ADMIN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only an administrator can delete app data")
    return await AppActivityService(db).delete_sim_data(_sim(sim_number))


@router.delete("/device")
async def remove_device(
    sim_number: str = Query(...),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Remove the app's phone from the report (app uninstalled). Old calls are kept. Admin only, not Sub Admin."""
    if current_user.role != UserRole.ADMIN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only an administrator can remove the app")
    return await AppActivityService(db).remove_devices(_sim(sim_number))


@router.get("/usage", response_model=AppUsageListResponse)
async def usage(
    sim_number: str = Query(...),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    d_from, d_to = _range(date_from, date_to)
    return await AppActivityService(db).list_usage(_sim(sim_number), d_from, d_to)
