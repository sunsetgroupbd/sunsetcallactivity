"""Meeting activity endpoints."""
from __future__ import annotations

from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import forbid_sub_admin_delete, get_current_user, require_admin
from app.db.session import get_db
from app.models.user import User
from app.schemas.meeting_activity import MeetingEntriesRead, MeetingEntriesUpsert
from app.schemas.outdoor_visit import (
    FairReturnPayload,
    FairStartPayload,
    MeetingEndPayload,
    MeetingStartPayload,
    OutdoorVisitCreate,
    MeetingCustomersResponse,
    OutdoorVisitRead,
    OutdoorVisitUpdate,
)
from app.schemas.meeting_report import MeetingReportResponse
from app.services.meeting_report_service import MeetingReportService
from app.services.meeting_service import MeetingService
from app.services.outdoor_visit_service import OutdoorVisitService

router = APIRouter(tags=["Meeting Activity"])


@router.get("/reports/{report_id}/meetings", response_model=MeetingEntriesRead)
async def get_meeting_entries(
    report_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = MeetingService(db)
    entries = await svc.get_entries(report_id, current_user)
    return MeetingEntriesRead(report_id=report_id, entries=list(entries))


@router.put("/reports/{report_id}/meetings", response_model=MeetingEntriesRead)
async def upsert_meeting_entries(
    report_id: int,
    data: MeetingEntriesUpsert,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = MeetingService(db)
    entries = await svc.upsert_entries(report_id, data, current_user)
    return MeetingEntriesRead(report_id=report_id, entries=list(entries))


# ── Outdoor & Live Meeting Tracking Endpoints ──────────────────────────────


@router.get("/meetings/active", response_model=Optional[OutdoorVisitRead])
async def get_active_meeting(
    visit_date: date = Query(..., description="Target date in YYYY-MM-DD"),
    employee_id: Optional[int] = Query(None, description="Employee ID filter (Admin/Supervisor only)"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Check if employee currently has any active meeting or field visit in progress."""
    svc = OutdoorVisitService(db)
    return await svc.get_active_meeting(visit_date, employee_id, current_user)


@router.post("/meetings/start", response_model=OutdoorVisitRead)
async def start_meeting(
    payload: MeetingStartPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Start an active meeting or visit timer."""
    svc = OutdoorVisitService(db)
    return await svc.start_meeting(payload, current_user)


@router.post("/meetings/end", response_model=OutdoorVisitRead)
async def end_meeting(
    payload: MeetingEndPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """End the active meeting, calculate duration, and sync to daily activity report."""
    svc = OutdoorVisitService(db)
    return await svc.end_meeting(payload, current_user)


@router.get("/outdoor-logs", response_model=List[OutdoorVisitRead])
async def get_outdoor_logs(
    visit_date: date = Query(..., description="Target date in YYYY-MM-DD"),
    employee_id: Optional[int] = Query(None, description="Employee ID filter (Admin/Supervisor only)"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Retrieve outdoor and fair visit logs for a specific date."""
    svc = OutdoorVisitService(db)
    return await svc.get_logs(visit_date, employee_id, current_user)


@router.get("/fair/active", response_model=Optional[OutdoorVisitRead])
async def get_active_fair(
    visit_date: date = Query(..., description="Target date in YYYY-MM-DD"),
    employee_id: Optional[int] = Query(None, description="Employee ID filter (Admin/Supervisor only)"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Check if employee is currently active on Fair Duty."""
    svc = OutdoorVisitService(db)
    return await svc.get_active_fair(visit_date, employee_id, current_user)


@router.post("/fair/start", response_model=OutdoorVisitRead)
async def start_fair_visit(
    payload: FairStartPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Record departure to a Real Estate Fair or Stall."""
    svc = OutdoorVisitService(db)
    return await svc.start_fair(payload, current_user)


@router.post("/fair/return", response_model=OutdoorVisitRead)
async def return_fair_visit(
    payload: FairReturnPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Record return from Fair, calculate duration, and mark Present."""
    svc = OutdoorVisitService(db)
    return await svc.return_fair(payload, current_user)


@router.post("/outdoor-logs", response_model=OutdoorVisitRead)
async def create_outdoor_log(
    payload: OutdoorVisitCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Create manual outdoor visit (Client/Site visit or Fair visit)."""
    svc = OutdoorVisitService(db)
    return await svc.create_log(payload, current_user)


@router.put("/outdoor-logs/{log_id}", response_model=OutdoorVisitRead)
async def update_outdoor_log(
    log_id: int,
    payload: OutdoorVisitUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Edit a meeting at any time: date, start/end time, customer, purpose, headcount, stage."""
    svc = OutdoorVisitService(db)
    return await svc.update_log(log_id, payload, current_user)


@router.get("/meetings/customers", response_model=MeetingCustomersResponse)
async def list_meeting_customers(
    onboarded: bool = Query(False),
    source: Optional[str] = Query(None),
    status: Optional[str] = Query(None, description="hp, p or fup (not onboarded only)"),
    search: Optional[str] = Query(None),
    employee_id: Optional[int] = Query(None, description="Executive (admin / sub admin only)"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Customers to pick a meeting from, with per-category stage counts."""
    svc = OutdoorVisitService(db)
    return await svc.list_customers(current_user, employee_id, onboarded, source, status, search)


@router.get("/meetings/report", response_model=MeetingReportResponse)
async def meeting_report(
    date_from: date = Query(...),
    date_to: date = Query(...),
    employee_id: Optional[int] = Query(None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Admin / sub admin: meetings, clients, guests, EMI / TB / New Share and cancels per executive."""
    if date_to < date_from:
        date_from, date_to = date_to, date_from
    if (date_to - date_from).days > 92:
        raise HTTPException(status_code=422, detail="Date range can be at most 3 months")
    return await MeetingReportService(db).report(date_from, date_to, employee_id)


@router.delete("/outdoor-logs/{log_id}")
async def delete_outdoor_log(
    log_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Delete an outdoor or fair visit log."""
    forbid_sub_admin_delete(current_user)
    svc = OutdoorVisitService(db)
    success = await svc.delete_log(log_id, current_user)
    return {"success": success}
