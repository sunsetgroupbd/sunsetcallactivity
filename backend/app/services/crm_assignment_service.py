"""
New Assignment leads from the Sunset CRM (crm.sunsetgroup.tech).

The CRM assigns a lead to a sales executive (SR). Every few minutes this server
reads GET /api/v1/crm/leads/new-assignment and puts each lead on that
executive's Call page, in the "New Assignment" category with stage "new".

Connection: an admin pastes the CRM token in Settings (saved in
integration_secrets, never shown again). A CRM Job ID + password in the
server .env also works; then the server logs in by itself.

Matching: the lead's `assigned_sr_job_id` is the employee's Employee ID here.
A lead whose Job ID matches no active employee is not saved; admins see it in
Settings as "unmatched" and it is tried again on the next sync.
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import time
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional, Set

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.fair import Fair
from app.models.integration_secret import IntegrationSecret
from app.models.lead import Lead
from app.models.user import User
from app.repositories.report_repo import ReportRepository
from app.services.call_service import sync_live_lead_counts_to_report
from app.services.fair_service import normalize_bd_mobile
from app.services.lead_service import follow_crm_source, get_dhaka_date_and_time

logger = logging.getLogger("uvicorn.error")

SOURCE = "new_assignment"
STAGE_NEW = "new"
SECRET_NAME = "sunset_crm_token"
PAGE_SIZE = 200
FAIRS_PATH = "/api/v1/crm/config/campaigns"  # fairs are made as Campaigns in the CRM
MAX_PAGES = 50

_lock = asyncio.Lock()
_token: Optional[str] = None
_token_exp: float = 0.0
_last_result: Optional[Dict[str, Any]] = None
_last_ok_at: float = 0.0  # time.monotonic() of the last successful sync

# Employees' "Check new leads" and the automatic sync skip the CRM if it was read this recently
MIN_GAP_SECONDS = 60
LOOP_MIN_GAP_SECONDS = 20


class CrmError(Exception):
    pass


def _env_login() -> bool:
    return bool(settings.SUNSET_CRM_JOB_ID and settings.SUNSET_CRM_PASSWORD)


async def saved_token(db: AsyncSession) -> Optional[str]:
    row = await db.get(IntegrationSecret, SECRET_NAME)
    return row.value if row and row.value else None


async def connection(db: AsyncSession) -> Optional[str]:
    """How the server reaches the CRM: "settings" (saved token), "server" (.env), or None."""
    if await saved_token(db):
        return "settings"
    if settings.SUNSET_CRM_TOKEN or _env_login():
        return "server"
    return None


async def save_token(db: AsyncSession, token: str, user_id: int) -> None:
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if row:
        row.value = token
        row.updated_by_id = user_id
    else:
        db.add(IntegrationSecret(name=SECRET_NAME, value=token, updated_by_id=user_id))
    await db.commit()


async def remove_token(db: AsyncSession) -> None:
    row = await db.get(IntegrationSecret, SECRET_NAME)
    if row:
        await db.delete(row)
        await db.commit()


def last_result() -> Optional[Dict[str, Any]]:
    return _last_result


def _jwt_exp(token: str) -> float:
    """Expiry time of a JWT (no signature check, we only need to know when to log in again)."""
    try:
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return float(json.loads(base64.urlsafe_b64decode(part)).get("exp") or 0)
    except Exception:
        return 0.0


def _pick_token(body: Any) -> Optional[str]:
    if isinstance(body, dict):
        for key in ("access_token", "token", "accessToken"):
            if isinstance(body.get(key), str):
                return body[key]
        for key in ("data", "tokens", "result"):
            found = _pick_token(body.get(key))
            if found:
                return found
    return None


async def _get_token(client: httpx.AsyncClient, force: bool = False) -> str:
    global _token, _token_exp
    if not (settings.SUNSET_CRM_JOB_ID and settings.SUNSET_CRM_PASSWORD):
        if settings.SUNSET_CRM_TOKEN:
            return settings.SUNSET_CRM_TOKEN
        raise CrmError("The CRM is not connected. Save the CRM token in Settings.")
    if not force and _token and time.time() < _token_exp - 60:
        return _token
    res = await client.post(
        "/api/v1/auth/login",
        json={"job_id": settings.SUNSET_CRM_JOB_ID, "password": settings.SUNSET_CRM_PASSWORD},
    )
    if res.status_code != 200:
        raise CrmError(f"CRM login failed ({res.status_code}). Check the CRM Job ID and password in the server .env.")
    token = _pick_token(res.json())
    if not token:
        raise CrmError("CRM login worked but sent no token.")
    _token = token
    _token_exp = _jwt_exp(token) or time.time() + 25 * 60
    return token


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=settings.SUNSET_CRM_URL.rstrip("/"), timeout=httpx.Timeout(60.0, connect=15.0))


async def check_token(token: str) -> None:
    """Raise CrmError unless the CRM accepts this token for the New Assignment list."""
    async with _client() as client:
        res = await client.get(
            "/api/v1/crm/leads/new-assignment",
            params={"page": 1, "page_size": 1},
            headers={"Authorization": f"Bearer {token}"},
        )
    if res.status_code in (401, 403):
        raise CrmError("The CRM did not accept this token.")
    if res.status_code != 200:
        raise CrmError(f"The CRM did not answer ({res.status_code}). Try again.")


async def _fetch_all(path: str, what: str, token: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every item of a paged CRM list. token = the one saved in Settings."""
    items: List[Dict[str, Any]] = []
    async with _client() as client:
        token = token or await _get_token(client)
        page = 1
        while page <= MAX_PAGES:
            params = {"page": page, "page_size": PAGE_SIZE, "order": "asc"}
            res = await client.get(path, params=params, headers={"Authorization": f"Bearer {token}"})
            if res.status_code == 401 and _env_login() and token == _token:
                token = await _get_token(client, force=True)
                continue
            if res.status_code in (401, 403):
                raise CrmError("The CRM did not accept the token. Save a new token in Settings.")
            if res.status_code != 200:
                raise CrmError(f"CRM did not send the {what} ({res.status_code}).")
            body = res.json()
            batch = body.get("items") or []
            items.extend(b for b in batch if isinstance(b, dict))
            total = int(body.get("total") or 0)
            if not batch or len(items) >= total:
                break
            page += 1
    return items


async def fetch_new_assignment_leads(token: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every lead in the CRM's New Assignment stage (all pages)."""
    return await _fetch_all("/api/v1/crm/leads/new-assignment", "leads", token)


async def fetch_fairs(token: Optional[str] = None) -> List[Dict[str, Any]]:
    """Fairs made in the CRM (its Campaigns list)."""
    return await _fetch_all(FAIRS_PATH, "fairs", token)


def _date(v: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _is_fair(it: Dict[str, Any]) -> bool:
    """A campaign tied to a non-fair source (e.g. Facebook) is not a fair."""
    src = (it.get("source_name") or "").strip().lower()
    return not src or "fair" in src


async def save_fairs(db: AsyncSession, items: List[Dict[str, Any]]) -> Dict[str, int]:
    """Create or update fairs from the CRM. Returns {crm id: fair id} for every CRM fair.

    Name, dates and description follow the CRM. A fair removed (or turned off)
    in the CRM is hidden here; its leads keep it. One gone from the CRM is also marked
    crm_removed_at, so an admin can delete it here when no lead uses it. Hiding one here stays hidden. Missing dates fall back to the
    day it was made in the CRM."""
    today, _, _ = get_dhaka_date_and_time()
    have = {f.crm_id: f for f in (await db.execute(select(Fair).where(Fair.crm_id.is_not(None)))).scalars().all()}
    seen: Dict[str, Fair] = {}
    for it in items:
        crm_id = _text(it.get("id"), 64)
        name = _text(it.get("name"), 150)
        if not crm_id or not name or not _is_fair(it):
            continue
        start = _date(it.get("start_date")) or _date(it.get("created_at")) or today
        end = _date(it.get("end_date")) or start
        if end < start:
            end = start
        values = {
            "name": name,
            "start_date": start,
            "end_date": end,
            "description": _text(it.get("description"), 2000),
            "is_active": it.get("is_active") is not False,
        }
        fair = have.get(crm_id)
        if fair is None:
            fair = Fair(crm_id=crm_id, **values)
            db.add(fair)
        else:
            # Turned off in the CRM hides it; turned on keeps the admin's Show / Hide choice here
            if values["is_active"]:
                values.pop("is_active")
            for key, val in values.items():
                if getattr(fair, key) != val:
                    setattr(fair, key, val)
        if fair.crm_removed_at is not None:
            fair.crm_removed_at = None  # back in the CRM
        seen[crm_id] = fair
    now = datetime.now(timezone.utc)
    for crm_id, fair in have.items():
        if crm_id not in seen:
            if fair.is_active:
                fair.is_active = False
            # a failed CRM call raises before this, so a missing fair really is gone from the CRM
            if fair.crm_removed_at is None:
                fair.crm_removed_at = now
    await db.flush()
    return {k: f.id for k, f in seen.items()}


def _text(v: Any, limit: int) -> Optional[str]:
    s = str(v).strip() if v is not None else ""
    return s[:limit] or None


def _employee_id(job_id: Any) -> Optional[int]:
    s = str(job_id or "").strip()
    return int(s) if s.isdigit() else None


async def save_leads(
    db: AsyncSession, items: List[Dict[str, Any]], fair_ids: Optional[Dict[str, int]] = None
) -> Dict[str, Any]:
    """Create or update dashboard leads from CRM New Assignment items.

    fair_ids: {CRM campaign id: fair id}; a lead from a CRM fair gets that fair."""
    fair_ids = fair_ids or {}
    today, _, _ = get_dhaka_date_and_time()
    result: Dict[str, Any] = {"received": len(items), "created": 0, "updated": 0, "unmatched": [], "invalid": 0}

    ids = [str(i.get("id")) for i in items if i.get("id")]
    existing: Dict[str, Lead] = {}
    for start in range(0, len(ids), 500):
        rows = (await db.execute(select(Lead).where(Lead.crm_lead_id.in_(ids[start:start + 500])))).scalars().all()
        existing.update({r.crm_lead_id: r for r in rows})

    emp_ids = {e for e in (_employee_id(i.get("assigned_sr_job_id")) for i in items) if e is not None}
    active: Set[int] = set()
    if emp_ids:
        active = set(
            (await db.execute(select(User.id).where(User.id.in_(emp_ids), User.is_active.is_(True)))).scalars().all()
        )

    touched: Set[int] = set()
    for it in items:
        crm_id = _text(it.get("id"), 64)
        if not crm_id:
            result["invalid"] += 1
            continue
        emp = _employee_id(it.get("assigned_sr_job_id"))
        if emp is None or emp not in active:
            result["unmatched"].append(
                {
                    "lead_code": _text(it.get("lead_code"), 50),
                    "job_id": _text(it.get("assigned_sr_job_id"), 30),
                    "sr_name": _text(it.get("assigned_sr_name"), 200),
                }
            )
            continue

        name = _text(it.get("name"), 200) or ""
        details = {
            "crm_lead_code": _text(it.get("lead_code"), 50),
            "crm_source": _text(it.get("source_name"), 100),
            "crm_project": _text(it.get("project_name"), 150),
            "crm_area": _text(it.get("area_name"), 150),
        }
        fair_id = fair_ids.get(str(it.get("campaign_id") or ""))
        lead = existing.get(crm_id)
        if lead:
            changed = False
            if fair_id and lead.fair_id is None:
                lead.fair_id = fair_id
                changed = True
            for key, val in details.items():
                if getattr(lead, key) != val:
                    setattr(lead, key, val)
                    changed = True
            if name and not (lead.name or "").strip():
                lead.name = name
                changed = True
            if follow_crm_source(lead, details["crm_source"], bool(lead.fair_id)):
                touched.add(lead.assigned_to_id)
                changed = True
            # The CRM moved the lead to someone else before it was called: follow the CRM,
            # unless Lead Exchange already moved it here (then it stays where it is)
            if lead.status == STAGE_NEW and lead.assigned_to_id != emp and not lead.exchange_count:
                touched.add(lead.assigned_to_id)
                lead.assigned_to_id = emp
                lead.exchange_assigned_at = datetime.now(timezone.utc)
                touched.add(emp)
                changed = True
            if changed:
                result["updated"] += 1
            continue

        phone = normalize_bd_mobile(it.get("mobile")) or _text(it.get("mobile"), 50)
        if not phone:
            result["invalid"] += 1
            continue
        db.add(
            Lead(
                name=name,
                phone=phone,
                source=SOURCE,
                status=STAGE_NEW,
                assigned_to_id=emp,
                lead_date=today,
                crm_lead_id=crm_id,
                crm_sr_job_id=_text(it.get("assigned_sr_job_id"), 30),
                fair_id=fair_id,
                # Lead Exchange: 14 hours to dial starts now
                exchange_first_at=datetime.now(timezone.utc),
                exchange_assigned_at=datetime.now(timezone.utc),
                **details,
            )
        )
        result["created"] += 1
        touched.add(emp)

    await db.flush()
    report_repo = ReportRepository(db)
    for emp in touched:
        report = await report_repo.get_or_create(emp, today)
        await sync_live_lead_counts_to_report(db, emp, report)
    await db.commit()
    return result


async def run_sync(db: AsyncSession, min_gap: float = 0) -> Dict[str, Any]:
    """Pull and save once. Never runs twice at the same time.

    min_gap: skip the CRM (return {"ok": True, "skipped": True}) when the last
    successful sync was less than this many seconds ago. Admin Sync now uses 0.
    """
    global _last_result, _last_ok_at
    # an employee's "Check new leads" must not wait behind a long import
    if min_gap and _lock.locked():
        return {"ok": True, "error": None, "skipped": True}
    async with _lock:
        if min_gap and _last_ok_at and time.monotonic() - _last_ok_at < min_gap:
            return {"ok": True, "error": None, "skipped": True}
        started = datetime.now(timezone.utc)
        try:
            token = await saved_token(db)
            # Fairs first, so new leads get their fair. A fairs error does not stop the leads.
            fair_ids: Dict[str, int] = {}
            fairs_error: Optional[str] = None
            try:
                fair_ids = await save_fairs(db, await fetch_fairs(token))
            except (CrmError, httpx.HTTPError) as e:
                fairs_error = str(e) or e.__class__.__name__
                logger.warning("CRM fairs sync: %s", fairs_error)
            # One API for every assigned lead, New Assignment included. If it fails, the New Assignment
            # API keeps new leads coming until it works again.
            from app.services import crm_assigned_service

            try:
                a = await crm_assigned_service.sync_assigned(db, token, fair_ids)
                out = {
                    "mode": "assigned",
                    "received": a.get("received", 0),
                    "created": a.get("created", 0),
                    "updated": sum(a.get(k, 0) for k in ("linked", "moved", "hidden", "shown", "source_changed")),
                    "invalid": a.get("invalid", 0),
                    "unmatched": a.get("unmatched", []),
                    "assigned": a,
                    "assigned_error": None,
                }
            except (CrmError, httpx.HTTPError) as e:
                await db.rollback()
                assigned_error = str(e) or e.__class__.__name__
                logger.warning("CRM assigned leads sync failed, using New Assignment: %s", assigned_error)
                out = await save_leads(db, await fetch_new_assignment_leads(token), fair_ids)
                out.update(mode="new_assignment", assigned=None, assigned_error=assigned_error)
            out["fairs"] = len(fair_ids)
            out["fairs_error"] = fairs_error
            out["ok"] = True
            out["error"] = None
        except (CrmError, httpx.HTTPError) as e:
            await db.rollback()
            out = {"ok": False, "error": str(e) or e.__class__.__name__}
        except Exception:
            await db.rollback()
            logger.exception("CRM New Assignment sync failed")
            out = {"ok": False, "error": "Sync failed on the server. See the server log."}
        out["synced_at"] = started.isoformat()
        out["skipped"] = False
        if out["ok"]:
            _last_ok_at = time.monotonic()
        _last_result = out
        return out


async def sync_loop() -> None:
    """Background task started with the app (SUNSET_CRM_SYNC_MINUTES > 0); does nothing until the CRM is connected."""
    from app.db.session import AsyncSessionFactory

    await asyncio.sleep(20)
    while True:
        try:
            async with AsyncSessionFactory() as db:
                # a shorter gap than the employees' one: an employee's check 30 s ago should not make
                # the automatic sync wait a whole extra minute
                out = await run_sync(db, min_gap=LOOP_MIN_GAP_SECONDS) if await connection(db) else {"ok": True}
            if not out.get("ok"):
                logger.warning("CRM New Assignment sync: %s", out.get("error"))
        except Exception:
            logger.exception("CRM New Assignment sync loop error")
        await asyncio.sleep(max(1, settings.SUNSET_CRM_SYNC_MINUTES) * 60)
