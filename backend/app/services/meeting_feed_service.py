"""Meeting feed for the Sunset CRM: the CRM reads every employee's meetings from here.

The CRM calls GET /integrations/meetings with an API key that a full admin makes
in Settings. Only a hash of the key is stored; the key itself is shown once.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.integration_secret import IntegrationSecret
from app.models.lead import Lead
from app.models.outdoor_visit import OutdoorVisitLog
from app.models.user import User
from app.services.outdoor_visit_service import parse_time_to_minutes

SECRET_NAME = "meeting_feed_api_key"
KEY_PREFIX = "smk_"
MAX_PAGE_SIZE = 500
MAX_RANGE_DAYS = 366

# Dashboard meeting type -> the type the CRM sees
TYPES = {"indoor": "indoor", "client_site": "outdoor", "outdoor": "outdoor", "fair": "fair", "team": "team", "mg": "mg"}
STATUSES = {"completed": "done", "in_progress": "in_progress", "cancelled": "cancelled"}


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


async def key_status(db: AsyncSession) -> Dict[str, Any]:
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if not row:
        return {"configured": False, "hint": None, "updated_at": None}
    _, _, hint = row.value.partition(":")
    return {"configured": True, "hint": hint or None, "updated_at": row.updated_at}


async def new_key(db: AsyncSession, user_id: int) -> str:
    """Make a new key (the old one stops working). Returns the key; it is not stored."""
    key = KEY_PREFIX + secrets.token_urlsafe(32)
    value = f"{_hash(key)}:{key[-4:]}"
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if row:
        row.value = value
        row.updated_by_id = user_id
    else:
        db.add(IntegrationSecret(name=SECRET_NAME, value=value, updated_by_id=user_id))
    await db.commit()
    return key


async def remove_key(db: AsyncSession) -> None:
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if row:
        await db.delete(row)
        await db.commit()


async def key_ok(db: AsyncSession, key: Optional[str]) -> bool:
    if not key:
        return False
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if not row:
        return False
    stored, _, _ = row.value.partition(":")
    return hmac.compare_digest(stored, _hash(key.strip()))


def _hhmm(t: Optional[str]) -> Optional[str]:
    m = parse_time_to_minutes(t)
    return None if m is None else f"{m // 60:02d}:{m % 60:02d}"


def _item(log: OutdoorVisitLog, emp_name: str, designation: Optional[str], lead: Optional[Lead]) -> Dict[str, Any]:
    clients = log.client_count
    if clients is None and (log.old_client_count is not None or log.new_client_count is not None):
        clients = (log.old_client_count or 0) + (log.new_client_count or 0)
    customer = None
    if lead is not None:
        customer = {
            "crm_lead_id": lead.crm_lead_id,
            "lead_code": lead.crm_lead_code,
            "name": lead.name or None,
            "mobile": lead.phone,
            "stage": lead.status,
            "category": lead.source,
            "onboarded": bool(lead.is_onboarded),
        }
    vtype = TYPES.get(log.visit_type, log.visit_type)
    return {
        "external_id": str(log.id),
        "job_id": str(log.employee_id),
        "employee_name": emp_name,
        "designation": designation,
        "meeting_date": log.visit_date.isoformat(),
        "type": vtype,
        "title": log.title,
        "fair_name": log.title if vtype == "fair" else None,
        "start_time": _hhmm(log.departure_time),
        "end_time": _hhmm(log.return_time),
        "duration_min": log.duration_minutes or 0,
        "status": STATUSES.get(log.status, log.status),
        "cancel_reason": log.cancel_reason,
        "purpose": log.purpose,
        "customer": customer,
        "clients": clients,
        "guests": log.guest_count,
        "extra_clients": log.extra_client_count,
        "extra_guests": log.extra_guest_count,
        "note": log.notes,
        "created_at": log.created_at.isoformat() if log.created_at else None,
        "updated_at": log.updated_at.isoformat() if log.updated_at else None,
    }


async def list_meetings(
    db: AsyncSession,
    date_from: date,
    date_to: date,
    updated_since: Optional[datetime],
    employee_id: Optional[int],
    page: int,
    page_size: int,
) -> Dict[str, Any]:
    conds = [OutdoorVisitLog.visit_date >= date_from, OutdoorVisitLog.visit_date <= date_to]
    if updated_since is not None:
        conds.append(OutdoorVisitLog.updated_at >= updated_since)
    if employee_id is not None:
        conds.append(OutdoorVisitLog.employee_id == employee_id)

    total = (await db.execute(select(func.count(OutdoorVisitLog.id)).where(*conds))).scalar_one()
    order = (
        (OutdoorVisitLog.updated_at, OutdoorVisitLog.id)
        if updated_since is not None
        else (OutdoorVisitLog.visit_date, OutdoorVisitLog.id)
    )
    rows = (
        await db.execute(
            select(OutdoorVisitLog, User.full_name, User.designation, Lead)
            .join(User, User.id == OutdoorVisitLog.employee_id)
            .outerjoin(Lead, Lead.id == OutdoorVisitLog.lead_id)
            .where(*conds)
            .order_by(*order)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    items: List[Dict[str, Any]] = [_item(log, name, desig, lead) for log, name, desig, lead in rows]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "date_from": date_from.isoformat(),
        "date_to": date_to.isoformat(),
    }
