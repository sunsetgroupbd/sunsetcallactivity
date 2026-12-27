"""Lead feeds the Sunset CRM reads with the meeting feed key.

Only leads that came from the CRM (with a crm_lead_id) are sent; the CRM cannot match
the others. Employees are sent as job_id (= our employee ID).

- lead_exchanges: every move (team / company / ni / junk / junk_admin)
- junk_leads: junk leads, waiting or given
- lead_dials: dials on CRM leads (also after the first call moved the lead to its
  own box, FB / Fair / ...)
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.models.lead import Lead, LeadCallLog, LeadExchange
from app.services.lead_exchange_service import _is_dial

DHAKA = timezone(timedelta(hours=6))


def _iso(v: Optional[datetime]) -> Optional[str]:
    if v is None:
        return None
    if v.tzinfo is None:
        v = v.replace(tzinfo=timezone.utc)
    return v.isoformat()


def _job(v: Optional[int]) -> Optional[str]:
    return str(v) if v is not None else None


def _between(col, date_from: date, date_to: date) -> List[ColumnElement]:
    """Dhaka days date_from..date_to (inclusive)."""
    start = datetime.combine(date_from, time.min, tzinfo=DHAKA)
    end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=DHAKA)
    return [col >= start, col < end]


def _lead(lead: Lead) -> Dict[str, Any]:
    return {"crm_lead_id": lead.crm_lead_id, "crm_lead_code": lead.crm_lead_code}


async def _page(db: AsyncSession, count_stmt, stmt, page: int, page_size: int):
    total = (await db.execute(count_stmt)).scalar_one()
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).all()
    return total, rows


def _envelope(items, total, page, page_size, date_from: date, date_to: date) -> Dict[str, Any]:
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "date_from": date_from.isoformat(),
        "date_to": date_to.isoformat(),
    }


async def list_exchanges(
    db: AsyncSession, date_from: date, date_to: date, updated_since: Optional[datetime],
    employee_id: Optional[int], page: int, page_size: int,
) -> Dict[str, Any]:
    conds = [Lead.crm_lead_id.is_not(None), *_between(LeadExchange.created_at, date_from, date_to)]
    if updated_since is not None:
        conds.append(LeadExchange.created_at >= updated_since)
    if employee_id is not None:
        conds.append(or_(LeadExchange.from_employee_id == employee_id, LeadExchange.to_employee_id == employee_id))
    base = select(LeadExchange, Lead).join(Lead, Lead.id == LeadExchange.lead_id).where(*conds)
    total, rows = await _page(
        db,
        select(func.count(LeadExchange.id)).join(Lead, Lead.id == LeadExchange.lead_id).where(*conds),
        base.order_by(LeadExchange.created_at, LeadExchange.id),
        page, page_size,
    )
    items = [
        {
            "id": e.id,
            **_lead(lead),
            "kind": e.kind,
            "from_job_id": _job(e.from_employee_id),
            "to_job_id": _job(e.to_employee_id),
            "by_admin_job_id": _job(e.by_id),
            "at": _iso(e.created_at),
        }
        for e, lead in rows
    ]
    return _envelope(items, total, page, page_size, date_from, date_to)


async def list_junk(
    db: AsyncSession, date_from: date, date_to: date, updated_since: Optional[datetime],
    employee_id: Optional[int], page: int, page_size: int,
) -> Dict[str, Any]:
    conds = [Lead.crm_lead_id.is_not(None), Lead.junk_at.is_not(None), *_between(Lead.junk_at, date_from, date_to)]
    if updated_since is not None:
        conds.append(or_(Lead.junk_at >= updated_since, Lead.junk_given_at >= updated_since))
    if employee_id is not None:
        conds.append(Lead.assigned_to_id == employee_id)
    total, rows = await _page(
        db,
        select(func.count(Lead.id)).where(*conds),
        select(Lead).where(*conds).order_by(Lead.junk_at, Lead.id),
        page, page_size,
    )
    items = [
        {
            **_lead(lead),
            "status": "given" if lead.junk_given_at else "waiting",
            "junk_at": _iso(lead.junk_at),
            "given_at": _iso(lead.junk_given_at),
            "holder_job_id": _job(lead.assigned_to_id),
            "stage": lead.status,
        }
        for (lead,) in rows
    ]
    return _envelope(items, total, page, page_size, date_from, date_to)


async def list_dials(
    db: AsyncSession, date_from: date, date_to: date, updated_since: Optional[datetime],
    employee_id: Optional[int], page: int, page_size: int,
) -> Dict[str, Any]:
    conds = [
        Lead.crm_lead_id.is_not(None),
        _is_dial(),
        *_between(LeadCallLog.called_at, date_from, date_to),
    ]
    if updated_since is not None:
        conds.append(LeadCallLog.called_at >= updated_since)
    if employee_id is not None:
        conds.append(LeadCallLog.caller_id == employee_id)
    total, rows = await _page(
        db,
        select(func.count(LeadCallLog.id)).join(Lead, Lead.id == LeadCallLog.lead_id).where(*conds),
        select(LeadCallLog, Lead).join(Lead, Lead.id == LeadCallLog.lead_id).where(*conds)
        .order_by(LeadCallLog.called_at, LeadCallLog.id),
        page, page_size,
    )
    items = [
        {
            "id": log.id,
            **_lead(lead),
            "job_id": _job(log.caller_id),
            "at": _iso(log.called_at),
            "result": log.to_status,
            "duration_sec": log.call_duration_seconds,
        }
        for log, lead in rows
    ]
    return _envelope(items, total, page, page_size, date_from, date_to)
