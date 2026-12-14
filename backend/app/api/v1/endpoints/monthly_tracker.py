"""Monthly Tracker (per-employee scorecard) endpoints — Admin & Sub-Admin only."""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_admin
from app.db.session import get_db
from app.models.user import User
from app.schemas.monthly_tracker import (
    MonthlyTrackerResponse,
    TrackerInputsResponse,
    TrackerInputsSave,
    TwdSave,
)
from app.services.monthly_tracker_service import MonthlyTrackerService

router = APIRouter(prefix="/monthly-tracker", tags=["Monthly Tracker"])


@router.get("", response_model=MonthlyTrackerResponse)
async def get_monthly_tracker(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$", description="YYYY-MM"),
    employee_id: Optional[int] = Query(None, description="One employee; omit for all"),
    date_from: Optional[date] = Query(None, description="Daily / range view start (inside the month)"),
    date_to: Optional[date] = Query(None, description="Daily / range view end (inside the month)"),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await MonthlyTrackerService(db).get_report(month, employee_id, date_from, date_to)


@router.get("/inputs", response_model=TrackerInputsResponse)
async def get_tracker_inputs(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    employee_id: int = Query(...),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await MonthlyTrackerService(db).get_inputs(month, employee_id)


@router.put("/inputs", response_model=TrackerInputsResponse)
async def save_tracker_inputs(
    payload: TrackerInputsSave,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await MonthlyTrackerService(db).save_inputs(payload, current_user)


@router.put("/twd")
async def save_twd(
    payload: TwdSave,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    twd, is_default = await MonthlyTrackerService(db).set_twd(payload.month, payload.twd)
    return {"month": payload.month, "twd": twd, "twd_is_default": is_default}
