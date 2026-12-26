"""Meeting and lead feeds for the Sunset CRM.

GET /integrations/meetings, /lead-exchanges, /junk-leads, /lead-dials: the CRM reads
them with the API key (header X-API-Key, or Authorization: Bearer <key>). The key is made in Settings by a
full admin and shown once; only its hash is kept.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_admin, require_delete_admin
from app.db.session import get_db
from app.models.user import User
from app.services import crm_lead_feed_service as lead_feed
from app.services import meeting_feed_service as feed
from app.services.lead_service import get_dhaka_date_and_time

router = APIRouter(prefix="/integrations", tags=["CRM meeting feed"])


def _key_from(x_api_key: Optional[str], authorization: Optional[str]) -> Optional[str]:
    if x_api_key:
        return x_api_key.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


@router.get("/meetings")
async def meetings_for_crm(
    date_from: Optional[date] = Query(None, description="Default: 30 days before date_to"),
    date_to: Optional[date] = Query(None, description="Default: today (Dhaka)"),
    updated_since: Optional[datetime] = Query(None, description="Only meetings created or changed at / after this time"),
    employee_id: Optional[int] = Query(None, description="Job ID of one employee"),
    page: int = Query(1, ge=1),
    page_size: int = Query(200, ge=1, le=feed.MAX_PAGE_SIZE),
    x_api_key: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    date_from, date_to = await _check(db, x_api_key, authorization, date_from, date_to)
    return await feed.list_meetings(db, date_from, date_to, updated_since, employee_id, page, page_size)


async def _check(db, x_api_key, authorization, date_from, date_to):
    """Key, then the date range (default: the last 30 days)."""
    if not await feed.key_ok(db, _key_from(x_api_key, authorization)):
        raise HTTPException(status_code=401, detail="Missing or wrong API key.")
    today, _, _ = get_dhaka_date_and_time()
    date_to = date_to or today
    date_from = date_from or (date_to - timedelta(days=30))
    if date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from cannot be after date_to.")
    if (date_to - date_from).days + 1 > feed.MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail=f"Ask for at most {feed.MAX_RANGE_DAYS} days at a time.")
    return date_from, date_to


def _lead_feed(path: str, fn, about: str, employee_about: str):
    async def handler(
        date_from: Optional[date] = Query(None, description="Default: 30 days before date_to"),
        date_to: Optional[date] = Query(None, description="Default: today (Dhaka)"),
        updated_since: Optional[datetime] = Query(None, description="Only rows new or changed at / after this time"),
        employee_id: Optional[int] = Query(None, description=employee_about),
        page: int = Query(1, ge=1),
        page_size: int = Query(200, ge=1, le=feed.MAX_PAGE_SIZE),
        x_api_key: Optional[str] = Header(None),
        authorization: Optional[str] = Header(None),
        db: AsyncSession = Depends(get_db),
    ) -> Dict[str, Any]:
        d_from, d_to = await _check(db, x_api_key, authorization, date_from, date_to)
        return await fn(db, d_from, d_to, updated_since, employee_id, page, page_size)

    handler.__name__ = path.strip("/").replace("-", "_") + "_for_crm"
    router.add_api_route(path, handler, methods=["GET"], summary=about)


_lead_feed("/lead-exchanges", lead_feed.list_exchanges, "Lead Exchange moves", "Job ID: moves from or to this employee")
_lead_feed("/junk-leads", lead_feed.list_junk, "Junk leads, waiting or given", "Job ID of the current holder")
_lead_feed("/lead-dials", lead_feed.list_dials, "Dials on New Assignment leads", "Job ID of the caller")


# ── Settings: the key (admin sees status; full admin makes or removes it) ──────

@router.get("/meeting-feed")
async def meeting_feed_status(_: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    return await feed.key_status(db)


@router.post("/meeting-feed/key")
async def make_meeting_feed_key(user: User = Depends(require_delete_admin), db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    """New key; the old one stops working. The key is returned only here, once."""
    key = await feed.new_key(db, user.id)
    return {"key": key, **(await feed.key_status(db))}


@router.delete("/meeting-feed/key")
async def remove_meeting_feed_key(_: User = Depends(require_delete_admin), db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    await feed.remove_key(db)
    return {"ok": True}
