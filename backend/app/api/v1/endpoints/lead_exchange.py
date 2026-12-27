"""Lead Exchange and Junk leads (admin and sub admin)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import aliased
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_admin
from app.db.session import get_db
from app.models.lead import Lead, LeadExchange
from app.models.user import User
from app.services import lead_exchange_service as ex

router = APIRouter(prefix="/lead-exchange", tags=["Lead Exchange"])


class JunkAssign(BaseModel):
    employee_ids: List[int] = Field(..., min_length=1, max_length=500)
    count: Optional[int] = Field(None, ge=1, le=5000, description="How many junk leads to give in total (default: all)")


@router.get("/summary")
async def summary(
    days: int = Query(7, ge=1, le=90),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    counts = dict(
        (
            await db.execute(
                select(LeadExchange.kind, func.count(LeadExchange.id))
                .where(LeadExchange.created_at >= since)
                .group_by(LeadExchange.kind)
            )
        ).all()
    )
    pool = (
        await db.execute(
            select(func.count(Lead.id)).where(
                Lead.junk_at.is_not(None), Lead.junk_given_at.is_(None), Lead.is_active.is_(True)
            )
        )
    ).scalar_one()
    waiting = (
        await db.execute(
            select(func.count(Lead.id)).where(
                Lead.source == ex.NEW_ASSIGNMENT,
                Lead.is_active.is_(True),
                Lead.junk_given_at.is_(None),
                Lead.is_onboarded.is_(False),
                Lead.exchange_assigned_at.is_not(None),
                (Lead.last_called_at.is_(None)) | (Lead.last_called_at < Lead.exchange_assigned_at),
            )
        )
    ).scalar_one()

    joiners = await ex.new_joiners(db)
    junk_got = dict(
        (
            await db.execute(
                select(LeadExchange.to_employee_id, func.count(LeadExchange.id))
                .where(
                    LeadExchange.to_employee_id.in_([u.id for u in joiners] or [0]),
                    LeadExchange.kind.in_(("junk", "junk_admin")),
                )
                .group_by(LeadExchange.to_employee_id)
            )
        ).all()
    )

    frm, to = aliased(User), aliased(User)
    recent = (
        await db.execute(
            select(LeadExchange, Lead.name, Lead.phone, frm.full_name, to.full_name)
            .join(Lead, Lead.id == LeadExchange.lead_id)
            .outerjoin(frm, frm.id == LeadExchange.from_employee_id)
            .outerjoin(to, to.id == LeadExchange.to_employee_id)
            .order_by(LeadExchange.created_at.desc(), LeadExchange.id.desc())
            .limit(50)
        )
    ).all()
    return {
        "days": days,
        "exchanged_team": counts.get("team", 0),
        "exchanged_company": counts.get("company", 0),
        "exchanged_ni": counts.get("ni", 0),
        "junk_given": counts.get("junk", 0) + counts.get("junk_admin", 0),
        "junk_pool": pool,
        "waiting_for_dial": waiting,
        "new_joiners": [
            {
                "id": u.id,
                "full_name": u.full_name,
                "joined": ex._joined(u).isoformat(),
                "junk_received": junk_got.get(u.id, 0),
            }
            for u in joiners
        ],
        "recent": [
            {
                "id": e.id,
                "lead_id": e.lead_id,
                "lead_name": name or None,
                "lead_phone": phone,
                "from_name": a,
                "to_name": b,
                "kind": e.kind,
                "at": e.created_at.isoformat() if e.created_at else None,
            }
            for e, name, phone, a, b in recent
        ],
        "rules": {
            "dial_hours": int(ex.DIAL_WINDOW.total_seconds() // 3600),
            "next_dial_hours": int(ex.NEXT_DIAL_WINDOW.total_seconds() // 3600),
            "team_days": ex.TEAM_PERIOD.days,
            "ni_hours": int(ex.NI_WAIT.total_seconds() // 3600),
            "ni_per_day": ex.NI_PER_DAY,
            "junk_ni_people": ex.JUNK_NI_PEOPLE,
            "new_joiner_days": ex.NEW_JOINER_DAYS,
            "junk_per_day": ex.JUNK_PER_DAY,
            "max_pending": ex.MAX_PENDING,
        },
        "last_run": ex.last_result(),
    }


@router.get("/junk")
async def junk_leads(
    limit: int = Query(200, ge=1, le=1000),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """Junk page: leads waiting to be given out, and the latest ones given."""
    holder = aliased(User)
    waiting = (
        await db.execute(
            select(Lead, holder.full_name)
            .outerjoin(holder, holder.id == Lead.assigned_to_id)
            .where(Lead.junk_at.is_not(None), Lead.junk_given_at.is_(None), Lead.is_active.is_(True))
            .order_by(Lead.junk_at, Lead.id)
            .limit(limit)
        )
    ).all()
    frm, to = aliased(User), aliased(User)
    given = (
        await db.execute(
            select(LeadExchange, Lead.name, Lead.phone, frm.full_name, to.full_name)
            .join(Lead, Lead.id == LeadExchange.lead_id)
            .outerjoin(frm, frm.id == LeadExchange.from_employee_id)
            .outerjoin(to, to.id == LeadExchange.to_employee_id)
            .where(LeadExchange.kind.in_(("junk", "junk_admin")))
            .order_by(LeadExchange.created_at.desc(), LeadExchange.id.desc())
            .limit(50)
        )
    ).all()
    return {
        "waiting": [
            {
                "id": lead.id,
                "name": lead.name or None,
                "phone": lead.phone,
                "source": lead.source,
                "holder_name": name,
                "total_calls": lead.total_calls_count or 0,
                "exchange_count": lead.exchange_count or 0,
                "junk_at": lead.junk_at.isoformat() if lead.junk_at else None,
            }
            for lead, name in waiting
        ],
        "given": [
            {
                "id": e.id,
                "lead_id": e.lead_id,
                "lead_name": name or None,
                "lead_phone": phone,
                "from_name": a,
                "to_name": b,
                "kind": e.kind,
                "at": e.created_at.isoformat() if e.created_at else None,
            }
            for e, name, phone, a, b in given
        ],
    }


@router.post("/run")
async def run_now(_: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    return await ex.run_all(db)


@router.post("/junk/assign")
async def assign_junk(data: JunkAssign, admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    """Share junk leads among the picked employees (even split, no daily limit)."""
    ids = sorted(set(data.employee_ids))
    people = list(
        (await db.execute(select(User).where(User.id.in_(ids), User.is_active.is_(True)))).scalars().all()
    )
    missing = [i for i in ids if i not in {u.id for u in people}]
    if missing:
        raise HTTPException(status_code=422, detail=f"Not an active employee: {', '.join(map(str, missing))}")
    given = await ex.give_junk(db, people, "junk_admin", by_id=admin.id, count=data.count)
    await db.commit()
    return {"given": sum(given.values()), "by_employee": {str(k): v for k, v in given.items()}}
