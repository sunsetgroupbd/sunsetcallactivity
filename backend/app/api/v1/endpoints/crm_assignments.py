"""Sunset CRM New Assignment sync: connection, status and a manual Sync now.

Status and Sync now: admin and sub admin. Saving or removing the CRM token:
full admin only. The token is never sent back.
"""
from __future__ import annotations

from typing import Any, Dict

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.permissions import require_admin, require_delete_admin
from app.db.session import get_db
from app.models.user import User
from app.services import crm_assignment_service as crm

router = APIRouter(prefix="/crm-assignments", tags=["CRM New Assignment"])


class CrmTokenIn(BaseModel):
    token: str = Field(..., min_length=20, max_length=4000)


@router.get("/status")
async def sync_status(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)) -> Dict[str, Any]:
    conn = await crm.connection(db)
    return {
        "configured": conn is not None,
        "connected_by": conn,
        "every_minutes": settings.SUNSET_CRM_SYNC_MINUTES,
        "last": crm.last_result(),
    }


@router.post("/sync")
async def sync_now(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)) -> Dict[str, Any]:
    if not await crm.connection(db):
        return {"ok": False, "error": "The CRM is not connected. Save the CRM token in Settings."}
    return await crm.run_sync(db)


@router.put("/token")
async def save_token(
    data: CrmTokenIn, db: AsyncSession = Depends(get_db), user: User = Depends(require_delete_admin)
) -> Dict[str, Any]:
    token = data.token.strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    try:
        await crm.check_token(token)
    except crm.CrmError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Could not reach the CRM. Try again.")
    await crm.save_token(db, token, user.id)
    return await crm.run_sync(db)


@router.delete("/token")
async def remove_token(db: AsyncSession = Depends(get_db), _: User = Depends(require_delete_admin)) -> Dict[str, Any]:
    await crm.remove_token(db)
    return {"ok": True}
