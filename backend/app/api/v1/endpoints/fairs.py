"""Fairs (set up by admin) and bulk fair-lead entry (executives)."""
from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import get_current_user, require_admin, require_delete_admin
from app.db.session import get_db
from app.models.user import User
from app.schemas.fair import (
    FairAssign,
    FairCreate,
    FairLeadDetails,
    FairLeadsCreate,
    FairLeadsCreated,
    FairLeadsList,
    FairRead,
    FairReport,
    FairUpdate,
    PhoneCheckResult,
    PhoneList,
)
from app.services.fair_service import FairService

router = APIRouter(prefix="/fairs", tags=["Fairs"])


@router.get("", response_model=List[FairRead])
async def list_fairs(
    current: bool = Query(False, description="Only active fairs that have not ended (the executive's picker)"),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await FairService(db).list_fairs(current_only=current)


@router.get("/report", response_model=FairReport)
async def fair_report(_: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    """Every fair with its leads by stage, plus fair leads that have no fair yet."""
    return await FairService(db).report()


@router.post("", response_model=FairRead, status_code=201)
async def create_fair(data: FairCreate, user: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    return await FairService(db).create_fair(data, user)


@router.put("/{fair_id}", response_model=FairRead)
async def update_fair(
    fair_id: int, data: FairUpdate, _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    return await FairService(db).update_fair(fair_id, data)


@router.delete("/{fair_id}", status_code=204)
async def delete_fair(fair_id: int, _: User = Depends(require_delete_admin), db: AsyncSession = Depends(get_db)):
    """Admin only. The fair's leads stay, with no fair chosen."""
    await FairService(db).delete_fair(fair_id)


# ── bulk fair leads ──────────────────────────────────────────────────────────

@router.post("/leads/check", response_model=PhoneCheckResult)
async def check_numbers(data: PhoneList, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Which numbers are new, invalid, typed twice, or already a lead (those are skipped)."""
    return await FairService(db).check(data.phones, user, data.employee_id)


@router.post("/leads", response_model=FairLeadsCreated)
async def add_fair_leads(
    data: FairLeadsCreate, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    return await FairService(db).create_leads(data.phones, data.fair_id, user, data.employee_id, data.names)


@router.get("/leads", response_model=FairLeadsList)
async def my_fair_leads(
    which: Literal["recent", "no_name", "no_fair"] = Query("recent"),
    employee_id: Optional[int] = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await FairService(db).list_leads(user, employee_id, which)


@router.put("/leads/details")
async def save_details(data: FairLeadDetails, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Set name and / or stage of fair leads."""
    return {"updated": await FairService(db).save_details(data, user)}


@router.put("/leads/fair")
async def assign_fair(data: FairAssign, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Give fair leads that had no fair (or the wrong one) a fair."""
    return {"updated": await FairService(db).assign_fair(data.lead_ids, data.fair_id, user)}
