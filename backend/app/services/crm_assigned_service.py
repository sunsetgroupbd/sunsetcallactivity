"""
Every lead the Sunset CRM has assigned to an executive (FB, Fair, Personal, Reference, Cold, old data...).

Reads GET /api/v1/crm/leads/assigned (oldest first, `updated_since`, deleted / unassigned leads stay
in the list with is_active false). This is the one CRM lead sync; the New Assignment API is used only
when this one fails (see crm_assignment_service.run_sync).

Rules:
- A lead in the CRM's New Assignment stage: New Assignment box, stage "new", Lead Exchange timer from now.
  Given to someone else in the CRM before it was called: it moves (not after a Lead Exchange move).
- A lead the employee already typed in here (same phone, same employee, no CRM link yet) is linked,
  not added twice. Its stage, remarks and date stay as they are.
- Other (old) leads get no Lead Exchange timer and keep the CRM's lead date, so today's numbers don't jump.
- The CRM's stage is used once, when the lead is added. After that the stage belongs to this app.
- The source box follows the CRM's source, also when it changes there (a New Assignment lead not called
  yet stays in New Assignment).
- Deleted / junked / unassigned in the CRM: hidden here (is_active false, crm_hidden true). The calls,
  remarks and meetings stay for the reports. Active again in the CRM: shown again.
- Moved to another executive in the CRM (its SR changed since the last sync): it moves here too.
  A Lead Exchange move here does not change the CRM's SR, so it is left alone.

- No employee here with the lead's SR Job ID: kept aside and tried again on every sync (the CRM won't
  send it again until it changes), so fixing the Employee ID here is enough.

Progress: the newest `updated_at` seen is kept in integration_secrets (not a secret, just hidden),
so the next run asks only for what changed. The leads kept aside are stored there too.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.integration_secret import IntegrationSecret
from app.models.lead import Lead
from app.models.user import User
from app.repositories.report_repo import ReportRepository
from app.services.call_service import sync_live_lead_counts_to_report
from app.services.fair_service import normalize_bd_mobile
from app.services.lead_service import crm_source_to_lead_source, follow_crm_source, get_dhaka_date_and_time

logger = logging.getLogger("uvicorn.error")

PATH = "/api/v1/crm/leads/assigned"
CURSOR_NAME = "sunset_crm_assigned_cursor_v2"  # v2: read everything once more to fix source boxes
PENDING_NAME = "sunset_crm_assigned_pending"  # CRM leads with no matching employee yet, tried every sync
MAX_PENDING = 5000
STAGE_NEW = "new"
NEW_ASSIGNMENT = "new_assignment"
PAGE_SIZE = 200
MAX_PAGES = 1000  # 200,000 leads in one run; the first run brings the old data

# CRM stage name (lower case) -> stage here. "New Assignment" is left to the New Assignment sync.
STAGE_WORDS: List[Tuple[Tuple[str, ...], str]] = [
    (("not interested", "not-interested", "ni"), "ni"),
    (("not reach", "unreach", "no answer", "not received", "nr"), "nr"),
    (("high potential", "high", "hp", "hot"), "hp"),
    (("follow", "fup", "fu"), "fup"),
    (("potential", "warm", "p"), "p"),
]
DEFAULT_STAGE = "fup"


# ── reading a CRM item (field names as in New Assignment, with a few likely alternatives) ──

def _get(it: Dict[str, Any], *keys: str) -> Any:
    for k in keys:
        v = it.get(k)
        if isinstance(v, dict):  # {"id": .., "name": ..}
            v = v.get("name") or v.get("title") or v.get("id")
        if v not in (None, ""):
            return v
    return None


def _text(v: Any, limit: int) -> Optional[str]:
    if v is None:
        return None
    s = " ".join(str(v).split())
    return s[:limit] or None


def _words(text: str) -> Set[str]:
    return set("".join(ch if ch.isalnum() else " " for ch in text).split())


def _match(name: Optional[str], table: List[Tuple[Tuple[str, ...], str]]) -> Optional[str]:
    """Phrases match inside the name, short codes (fb, hp, p...) only as whole words."""
    if not name:
        return None
    low = name.lower()
    words = _words(low)
    for keys, target in table:
        for k in keys:
            if (" " in k or "-" in k or len(k) > 3) and k in low:
                return target
            if k in words:
                return target
    return None


def map_source(source_name: Optional[str], is_fair: bool) -> Tuple[str, bool]:
    """(source box, known?), with the same rule New Assignment leads use. A CRM fair campaign is a Fair lead.
    Not known = a name that fell to Cold without saying cold (admins see these names in Settings)."""
    if is_fair:
        return "fair_lead", True
    box = crm_source_to_lead_source(source_name)
    return box, box != "cold_lead" or "cold" in (source_name or "").lower()


def is_new_assignment_stage(stage: Optional[str]) -> bool:
    low = (stage or "").lower()
    return "new assign" in low or low.replace("_", " ").strip() == "new assignment"


def map_stage(stage: Optional[str]) -> str:
    return _match(stage, STAGE_WORDS) or DEFAULT_STAGE


def _date(v: Any) -> Optional[date]:
    if not v:
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def _when(v: Any) -> Optional[datetime]:
    if not v:
        return None
    try:
        dt = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def is_active_item(it: Dict[str, Any]) -> bool:
    if it.get("is_active") is False or it.get("deleted") is True or it.get("is_deleted") is True:
        return False
    status = str(it.get("status") or "").lower()
    return status not in ("deleted", "junk")


def employee_id(job_id: Any) -> Optional[int]:
    try:
        return int(str(job_id).strip())
    except (TypeError, ValueError):
        return None


def _phone_variants(phone: str) -> List[str]:
    """How the same number may have been typed in here: 01…, +8801…, 8801…, 1…"""
    return [phone, "+88" + phone, "88" + phone, phone[1:]]


# ── cursor ───────────────────────────────────────────────────────────────────

async def _read(db: AsyncSession, name: str) -> Optional[str]:
    row = await db.get(IntegrationSecret, name)
    return row.value if row and row.value else None


async def _write(db: AsyncSession, name: str, value: str) -> None:
    row = await db.get(IntegrationSecret, name)
    if row:
        row.value = value
    else:
        db.add(IntegrationSecret(name=name, value=value))
    await db.commit()


async def _cursor(db: AsyncSession) -> Optional[str]:
    return await _read(db, CURSOR_NAME)


async def _pending(db: AsyncSession) -> List[Dict[str, Any]]:
    try:
        items = json.loads(await _read(db, PENDING_NAME) or "[]")
    except ValueError:
        return []
    return [i for i in items if isinstance(i, dict)]


def _unmatched(it: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "lead_code": _text(_get(it, "lead_code", "code"), 50),
        "job_id": _text(_get(it, "assigned_sr_job_id", "sr_job_id", "job_id"), 30),
        "sr_name": _text(_get(it, "assigned_sr_name", "sr_name"), 200),
    }


# ── saving one page ──────────────────────────────────────────────────────────

async def save_assigned(
    db: AsyncSession, items: Iterable[Dict[str, Any]], fair_ids: Optional[Dict[str, int]] = None
) -> Dict[str, Any]:
    fair_ids = fair_ids or {}
    items = [i for i in items if isinstance(i, dict)]
    today, _, _ = get_dhaka_date_and_time()
    out: Dict[str, Any] = {
        "received": len(items), "created": 0, "new_assignment": 0, "linked": 0, "moved": 0, "hidden": 0,
        "shown": 0, "source_changed": 0, "invalid": 0,
        "pending": [],  # raw items with no matching employee: tried again next sync
        "done": [],  # ids fully handled (no longer waiting)
        "unknown_sources": set(),
    }

    ids = [str(i.get("id")) for i in items if i.get("id")]
    existing: Dict[str, Lead] = {}
    for start in range(0, len(ids), 500):
        rows = (await db.execute(select(Lead).where(Lead.crm_lead_id.in_(ids[start:start + 500])))).scalars().all()
        existing.update({r.crm_lead_id: r for r in rows})

    emps = {e for e in (employee_id(_get(i, "assigned_sr_job_id", "sr_job_id", "job_id")) for i in items) if e is not None}
    active: Set[int] = set()
    if emps:
        active = set((await db.execute(select(User.id).where(User.id.in_(emps), User.is_active.is_(True)))).scalars().all())

    # leads typed in here by hand, to link instead of adding twice: (employee, number) -> lead
    wanted: Dict[str, str] = {}
    for it in items:
        if str(it.get("id")) in existing:
            continue
        num = normalize_bd_mobile(_get(it, "mobile", "phone", "phone_number"))
        if num:
            for v in _phone_variants(num):
                wanted[v] = num
    manual: Dict[Tuple[int, str], Lead] = {}
    if wanted and active:
        keys = list(wanted)
        for start in range(0, len(keys), 500):
            rows = (
                await db.execute(
                    select(Lead).where(
                        Lead.crm_lead_id.is_(None),
                        Lead.assigned_to_id.in_(active),
                        Lead.phone.in_(keys[start:start + 500]),
                    )
                )
            ).scalars().all()
            for r in rows:
                manual.setdefault((r.assigned_to_id, wanted[r.phone]), r)

    touched: Set[int] = set()
    added: Set[str] = set()
    now = datetime.now(timezone.utc)
    for it in items:
        crm_id = _text(it.get("id"), 64)
        if not crm_id:
            out["invalid"] += 1
            continue
        if crm_id in added:
            continue  # the same lead twice in one page
        out["done"].append(crm_id)  # taken back out below if it has to wait for an employee
        live = is_active_item(it)
        job = _text(_get(it, "assigned_sr_job_id", "sr_job_id", "job_id"), 30)
        emp = employee_id(job)
        campaign = str(_get(it, "campaign_id") or "")
        fair_id = fair_ids.get(campaign)
        source_name = _text(_get(it, "source_name", "source"), 100)
        stage_name = _text(_get(it, "stage_name", "stage", "lead_stage"), 100)
        details = {
            "crm_lead_code": _text(_get(it, "lead_code", "code"), 50),
            "crm_source": source_name,
            "crm_project": _text(_get(it, "project_name", "project"), 150),
            "crm_area": _text(_get(it, "area_name", "area"), 150),
        }
        name = _text(_get(it, "name", "full_name", "customer_name"), 200) or ""

        lead = existing.get(crm_id)
        if lead:
            if not live:
                if lead.is_active:
                    lead.is_active = False
                    lead.crm_hidden = True
                    out["hidden"] += 1
                    touched.add(lead.assigned_to_id)
                continue
            if lead.crm_hidden:
                lead.is_active = True
                lead.crm_hidden = False
                out["shown"] += 1
                touched.add(lead.assigned_to_id)
            for key, val in details.items():
                if val is not None and getattr(lead, key) != val:
                    setattr(lead, key, val)
            if fair_id and lead.fair_id is None:
                lead.fair_id = fair_id
            if name and not (lead.name or "").strip():
                lead.name = name
            if follow_crm_source(lead, source_name, bool(lead.fair_id)):
                out["source_changed"] += 1
                touched.add(lead.assigned_to_id)
            # Follow the CRM's executive when it gave the lead to someone else since we last looked, or
            # (New Assignment) before it was called. A Lead Exchange move here does not change the CRM's SR.
            sr_changed = bool(job and lead.crm_sr_job_id and job != lead.crm_sr_job_id)
            uncalled_new = lead.status == STAGE_NEW and not lead.exchange_count
            if job and (sr_changed or uncalled_new) and lead.assigned_to_id != emp:
                if emp is None or emp not in active:
                    out["done"].pop()
                    out["pending"].append(it)
                    continue
                touched.update((lead.assigned_to_id, emp))
                lead.assigned_to_id = emp
                lead.delegated_to_id = None
                lead.exchange_assigned_at = now
                out["moved"] += 1
            if job:
                lead.crm_sr_job_id = job
            continue

        if not live:
            continue  # deleted before we ever saw it
        if emp is None or emp not in active:
            out["done"].pop()
            out["pending"].append(it)
            continue
        phone = normalize_bd_mobile(_get(it, "mobile", "phone", "phone_number"))
        if not phone:
            out["invalid"] += 1
            continue

        mine = manual.pop((emp, phone), None)
        if mine:
            mine.crm_lead_id = crm_id
            mine.crm_sr_job_id = job
            for key, val in details.items():
                if val is not None:
                    setattr(mine, key, val)
            if fair_id and mine.fair_id is None:
                mine.fair_id = fair_id
            if name and not (mine.name or "").strip():
                mine.name = name
            follow_crm_source(mine, source_name, bool(mine.fair_id))
            touched.add(emp)
            added.add(crm_id)
            out["linked"] += 1
            continue

        if is_new_assignment_stage(stage_name):
            # New Assignment: today's lead, 14 hours to dial starts now
            new = {"source": NEW_ASSIGNMENT, "status": STAGE_NEW, "lead_date": today,
                   "exchange_first_at": now, "exchange_assigned_at": now}
            out["new_assignment"] += 1
        else:
            source, known = map_source(source_name, bool(fair_id))
            if not known and source_name:
                out["unknown_sources"].add(source_name)
            lead_day = _date(_get(it, "lead_date", "assigned_at", "created_at")) or today
            new = {"source": source, "status": map_stage(stage_name), "lead_date": min(lead_day, today)}
        db.add(
            Lead(
                name=name,
                phone=phone,
                assigned_to_id=emp,
                crm_lead_id=crm_id,
                crm_sr_job_id=job,
                fair_id=fair_id,
                **new,
                **details,
            )
        )
        added.add(crm_id)
        out["created"] += 1
        touched.add(emp)

    await db.flush()
    repo = ReportRepository(db)
    for e in touched:
        await sync_live_lead_counts_to_report(db, e, await repo.get_or_create(e, today))
    await db.commit()
    return out


def _merge(total: Dict[str, Any], part: Dict[str, Any]) -> None:
    for k, v in part.items():
        if k in ("pending", "done"):
            continue
        if isinstance(v, int):
            total[k] = total.get(k, 0) + v
        elif isinstance(v, list):
            total.setdefault(k, []).extend(v)
        elif isinstance(v, set):
            total.setdefault(k, set()).update(v)


async def sync_assigned(db: AsyncSession, token: Optional[str], fair_ids: Dict[str, int]) -> Dict[str, Any]:
    """Pull every changed page and save it. Raises on a CRM error (the caller records it)."""
    from app.services import crm_assignment_service as crm

    async with crm._client() as client:
        return await _pull(db, client, token or await crm._get_token(client), fair_ids, crm.CrmError)


async def _pull(db: AsyncSession, client: Any, token: str, fair_ids: Dict[str, int], CrmError: type) -> Dict[str, Any]:
    since = await _cursor(db)
    started = datetime.now(timezone.utc)
    total: Dict[str, Any] = {"unknown_sources": set()}
    newest: Optional[datetime] = None

    # leads still waiting for an employee: id -> CRM item (the newest copy wins)
    waiting: Dict[str, Dict[str, Any]] = {}

    def keep(part: Dict[str, Any]) -> None:
        for i in part["done"]:
            waiting.pop(i, None)
        for it in part["pending"]:
            waiting[str(it.get("id"))] = it

    old = await _pending(db)
    if old:
        part = await save_assigned(db, old, fair_ids)
        keep(part)
        part["received"] = 0  # not new from the CRM
        _merge(total, part)

    page = 1
    while page <= MAX_PAGES:
        params: Dict[str, Any] = {"page": page, "page_size": PAGE_SIZE}
        if since:
            params["updated_since"] = since
        res = await client.get(PATH, params=params, headers={"Authorization": f"Bearer {token}"})
        if res.status_code in (401, 403):
            raise CrmError("The CRM token cannot read all assigned leads. Ask the CRM team to allow /leads/assigned.")
        if res.status_code != 200:
            raise CrmError(f"CRM did not send the assigned leads ({res.status_code}).")
        body = res.json()
        batch = body.get("items") if isinstance(body, dict) else body
        batch = [b for b in (batch or []) if isinstance(b, dict)]
        if batch:
            part = await save_assigned(db, batch, fair_ids)
            keep(part)
            _merge(total, part)
            for b in batch:
                t = _when(b.get("updated_at"))
                if t and (newest is None or t > newest):
                    newest = t
        count = int(body.get("total") or 0) if isinstance(body, dict) else 0
        if not batch or len(batch) < PAGE_SIZE or (count and page * PAGE_SIZE >= count):
            break
        page += 1

    # next run: only what changed after the newest row seen. Nothing came: keep the old point (the CRM's
    # clock may differ from ours). Rows without updated_at: a little before this run started.
    nxt = newest or (started - timedelta(minutes=10) if total.get("received") else None)
    if nxt:
        await _write(db, CURSOR_NAME, nxt.isoformat())
    if old or waiting:
        await _write(db, PENDING_NAME, json.dumps(list(waiting.values())[-MAX_PENDING:], default=str))
    total["unmatched"] = [_unmatched(it) for it in list(waiting.values())[:200]]
    total["waiting"] = len(waiting)
    total["unknown_sources"] = sorted(total["unknown_sources"])[:50]
    total["first_run"] = since is None
    return total
