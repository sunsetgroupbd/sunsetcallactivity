"""Sunset CRM New Assignment sync: status and a manual Sync now (admin / sub admin)."""
from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.permissions import require_admin
from app.db.session import get_db
from app.models.user import User
from app.services import crm_assignment_service as crm

router = APIRouter(prefix="/crm-assignments", tags=["CRM New Assignment"])


@router.get("/status")
async def sync_status(_: User = Depends(require_admin)) -> Dict[str, Any]:
    return {
        "configured": crm.is_configured(),
        "every_minutes": settings.SUNSET_CRM_SYNC_MINUTES,
        "last": crm.last_result(),
    }


@router.post("/sync")
async def sync_now(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)) -> Dict[str, Any]:
    if not crm.is_configured():
        return {"ok": False, "error": "CRM login is not set up on the server."}
    return await crm.run_sync(db)
