"""Lead Exchange and Junk leads.

Exchange (only New Assignment leads):
  * The first holder has 14 hours (clock time) from getting the lead to dial it. Any
    dial counts, NR too. If not dialed, the lead goes to someone else in the holder's
    team, the best performer first. After that first move each new holder gets 24 hours.
  * From 7 days after the lead first arrived, it goes to anyone in the company.
  * People who already had the lead are skipped while someone new is left.

NI Exchange (any lead): 24 hours after the holder marks a lead NI (and it is still NI,
or NR after the NI), it goes to the best performer in the holder's team who has not had it, as FUP.
If that person marks it NI too, 24 hours later it moves again. Nobody new left in the
team: anyone in the company. At most NI_PER_DAY a person a day.

Junk: NI from 5 different employees (or nobody new is left to try it). Junk leads are
given to new joiners (joined in the last 30 days) automatically, or by an admin to
picked employees. A junk lead given out starts again as FUP and is never junked again.

Performance over the last 30 days, from records that work the same on Android and
iPhone (no "connected" call, which is only what the employee picked):
  40% HP/P rate (HP / P results / dials), 30% meetings done with a lead (indoor /
  outdoor), 20% leads onboarded, 10% activity (dials / daily dial target, at most 100%).
  HP/P rate, meetings and onboards are compared with the best in the company (0..1).
  Under MIN_DIALS dials: the team's average score (else the company's).
Ties go to whoever has fewer undialed New Assignment leads; anyone already holding
MAX_PENDING of those is skipped.
"""
from __future__ import annotations

import asyncio
import logging
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead, LeadCallLog, LeadExchange
from app.models.outdoor_visit import OutdoorVisitLog
from app.repositories.targets_repo import TargetsRepository
from app.models.user import User, UserRole
from app.repositories.report_repo import ReportRepository
from app.services.call_service import sync_live_lead_counts_to_report
from app.services.lead_service import get_dhaka_date_and_time

logger = logging.getLogger("uvicorn.error")

NEW_ASSIGNMENT = "new_assignment"
DIAL_WINDOW = timedelta(hours=14)  # first holder (straight from the CRM)
NEXT_DIAL_WINDOW = timedelta(hours=24)  # every holder after the lead was exchanged
TEAM_PERIOD = timedelta(days=7)
PERF_DAYS = 30
MIN_DIALS = 50  # fewer dials in PERF_DAYS: the team's average score
DEFAULT_DIAL_TARGET = 150  # a day, when no target is set
SCORE_WEIGHTS = {"hp_p": 0.4, "meetings": 0.3, "onboarded": 0.2, "activity": 0.1}
MEETING_TYPES = ("indoor", "outdoor", "client_site")
MAX_PENDING = 25  # skip people already sitting on this many undialed New Assignment leads
NI_WAIT = timedelta(hours=24)  # NI with the holder this long, then it moves
NI_PER_DAY = 20  # most NI leads one person gets by NI Exchange in a day
JUNK_NI_PEOPLE = 5  # NI from this many different employees -> junk
NEW_JOINER_DAYS = 30
JUNK_PER_DAY = 30  # most junk leads one new joiner gets automatically in a day
SALES_ROLES = (UserRole.EMPLOYEE, UserRole.TL, UserRole.CO)
LOOP_MINUTES = 5
# Admin transfers write a call-log line too; those are not dials
_NOT_A_DIAL = "[Lead Handover]%"

_lock = asyncio.Lock()
_last: Optional[Dict[str, Any]] = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _is_dial():
    return or_(LeadCallLog.notes.is_(None), ~LeadCallLog.notes.like(_NOT_A_DIAL))


def last_result() -> Optional[Dict[str, Any]]:
    return _last


# ── who can get a lead ───────────────────────────────────────────────────────

async def _sales_staff(db: AsyncSession) -> List[User]:
    return list(
        (
            await db.execute(
                select(User).where(User.is_active.is_(True), User.role.in_(SALES_ROLES)).order_by(User.id)
            )
        ).scalars().all()
    )


def _working_days(start: date, end: date) -> int:
    """Days in [start, end] without Fridays."""
    return sum(1 for n in range((end - start).days + 1) if (start + timedelta(days=n)).weekday() != 4)


async def _dial_targets(db: AsyncSession, ids: List[int], today: date) -> Dict[int, int]:
    repo = TargetsRepository(db)
    out: Dict[int, int] = {}
    for emp in ids:
        t = await repo.get_effective_target(today, emp)
        out[emp] = (t.dialed_calls_target if t and t.dialed_calls_target else None) or DEFAULT_DIAL_TARGET
    return out


async def _scores(db: AsyncSession, people: Iterable[User]) -> Dict[int, float]:
    """Performance score 0..1 per employee (see the module notes)."""
    people = list(people)
    ids = [u.id for u in people]
    if not ids:
        return {}
    since = _now() - timedelta(days=PERF_DAYS)
    today, _, _ = get_dhaka_date_and_time()
    first_day = today - timedelta(days=PERF_DAYS - 1)

    dials: Dict[int, int] = {}
    hp_p: Dict[int, int] = {}
    for caller, n, hot in (
        await db.execute(
            select(
                LeadCallLog.caller_id,
                func.count(LeadCallLog.id),
                func.sum(case((LeadCallLog.to_status.in_(("hp", "p")), 1), else_=0)),
            )
            .where(LeadCallLog.caller_id.in_(ids), LeadCallLog.called_at >= since, _is_dial())
            .group_by(LeadCallLog.caller_id)
        )
    ).all():
        dials[caller], hp_p[caller] = int(n or 0), int(hot or 0)
    meetings = dict(
        (
            await db.execute(
                select(OutdoorVisitLog.employee_id, func.count(OutdoorVisitLog.id))
                .where(
                    OutdoorVisitLog.employee_id.in_(ids),
                    OutdoorVisitLog.visit_date >= first_day,
                    OutdoorVisitLog.lead_id.is_not(None),
                    OutdoorVisitLog.status == "completed",
                    OutdoorVisitLog.visit_type.in_(MEETING_TYPES),
                )
                .group_by(OutdoorVisitLog.employee_id)
            )
        ).all()
    )
    onboarded = dict(
        (
            await db.execute(
                select(Lead.onboarded_by_id, func.count(Lead.id))
                .where(Lead.onboarded_by_id.in_(ids), Lead.is_onboarded.is_(True), Lead.onboarded_at >= since)
                .group_by(Lead.onboarded_by_id)
            )
        ).all()
    )
    targets = await _dial_targets(db, ids, today)
    days = _working_days(first_day, today)

    # Only people with enough dials are scored; the best among them sets the scale
    judged = [e for e in ids if dials.get(e, 0) >= MIN_DIALS]
    rate = {e: hp_p.get(e, 0) / dials[e] for e in judged}
    best_rate = max(rate.values(), default=0) or 1
    best_meet = max((meetings.get(e, 0) for e in judged), default=0) or 1
    best_onb = max((onboarded.get(e, 0) for e in judged), default=0) or 1
    w = SCORE_WEIGHTS

    scored: Dict[int, float] = {}
    for e in judged:
        activity = min(1.0, dials[e] / float(targets[e] * days)) if days else 0.0
        scored[e] = (
            w["hp_p"] * rate.get(e, 0) / best_rate
            + w["meetings"] * meetings.get(e, 0) / best_meet
            + w["onboarded"] * onboarded.get(e, 0) / best_onb
            + w["activity"] * activity
        )

    # Too few dials to judge: the team's average (else the company's)
    company_avg = sum(scored.values()) / len(scored) if scored else 0.0
    team_scores: Dict[Optional[int], List[float]] = defaultdict(list)
    for u in people:
        if u.id in scored and u.team_id is not None:
            team_scores[u.team_id].append(scored[u.id])
    out = dict(scored)
    for u in people:
        if u.id not in out:
            mates = team_scores.get(u.team_id) if u.team_id is not None else None
            out[u.id] = sum(mates) / len(mates) if mates else company_avg
    return out


async def _pending(db: AsyncSession, ids: Iterable[int]) -> Dict[int, int]:
    """Undialed New Assignment leads each person holds now."""
    ids = list(ids)
    if not ids:
        return {}
    rows = (
        await db.execute(
            select(Lead.assigned_to_id, func.count(Lead.id))
            .where(
                Lead.assigned_to_id.in_(ids),
                Lead.source == NEW_ASSIGNMENT,
                Lead.is_active.is_(True),
                Lead.is_onboarded.is_(False),
                Lead.junk_given_at.is_(None),
                or_(Lead.last_called_at.is_(None), Lead.last_called_at < Lead.exchange_assigned_at),
            )
            .group_by(Lead.assigned_to_id)
        )
    ).all()
    return {emp: n for emp, n in rows}


def _rank(people: Sequence[User], scores: Dict[int, float], pending: Dict[int, int]) -> List[User]:
    return sorted(people, key=lambda u: (-scores.get(u.id, 0.0), pending.get(u.id, 0), u.id))


# ── exchange ─────────────────────────────────────────────────────────────────

def dial_time_up(now: datetime, early: timedelta = timedelta(0)):
    """SQL: the holder's time to dial is over (or ends within `early`): 14 hours for the
    first holder, 24 hours once the lead was exchanged."""
    first = func.coalesce(Lead.exchange_count, 0) == 0
    return or_(
        and_(first, Lead.exchange_assigned_at <= now - DIAL_WINDOW + early),
        and_(~first, Lead.exchange_assigned_at <= now - NEXT_DIAL_WINDOW + early),
    )


async def _due_leads(db: AsyncSession, now: datetime) -> List[Lead]:
    """New Assignment leads whose holder has not dialed them in time (14 h, then 24 h)."""
    return list(
        (
            await db.execute(
                select(Lead)
                .where(
                    Lead.source == NEW_ASSIGNMENT,
                    Lead.is_active.is_(True),
                    Lead.is_onboarded.is_(False),
                    Lead.junk_given_at.is_(None),  # junk given out: Reassigned box, no 14 h
                    Lead.exchange_assigned_at.is_not(None),
                    dial_time_up(now),
                    or_(Lead.last_called_at.is_(None), Lead.last_called_at < Lead.exchange_assigned_at),
                )
                .order_by(Lead.exchange_assigned_at, Lead.id)
            )
        ).scalars().all()
    )


async def _start_clock(db: AsyncSession, now: datetime) -> int:
    """New Assignment leads with no clock yet (made before this feature) start now.
    One that was already dialed (NR too) counts as dialed by its holder."""
    rows = (
        await db.execute(
            select(Lead).where(Lead.source == NEW_ASSIGNMENT, Lead.exchange_assigned_at.is_(None))
        )
    ).scalars().all()
    for lead in rows:
        dialed = _aware(lead.last_called_at)
        lead.exchange_assigned_at = min(dialed, now) if dialed else now
        lead.exchange_first_at = lead.exchange_first_at or now
    return len(rows)


async def _history(db: AsyncSession, lead_ids: List[int]) -> Dict[int, Set[int]]:
    """Everyone who already held each lead (from the exchange history)."""
    had: Dict[int, Set[int]] = defaultdict(set)
    if not lead_ids:
        return had
    for lead_id, a, b in (
        await db.execute(
            select(LeadExchange.lead_id, LeadExchange.from_employee_id, LeadExchange.to_employee_id).where(
                LeadExchange.lead_id.in_(lead_ids)
            )
        )
    ).all():
        had[lead_id].update(x for x in (a, b) if x)
    return had


async def run_exchange(db: AsyncSession, now: Optional[datetime] = None) -> Dict[str, int]:
    now = now or _now()
    started = await _start_clock(db, now)
    due = await _due_leads(db, now)
    result = {"started": started, "checked": len(due), "team": 0, "company": 0, "stuck": 0}
    if not due:
        await db.flush()
        return result

    staff = await _sales_staff(db)
    by_id = {u.id: u for u in staff}
    scores = await _scores(db, staff)
    pending = await _pending(db, by_id)
    had = await _history(db, [l.id for l in due])
    holders = {l.assigned_to_id for l in due}
    holder_team = {
        uid: team
        for uid, team in (await db.execute(select(User.id, User.team_id).where(User.id.in_(holders)))).all()
    }
    touched: Set[int] = set()

    for lead in due:
        holder = lead.assigned_to_id
        tried = had[lead.id] | {holder}
        first = _aware(lead.exchange_first_at) or _aware(lead.exchange_assigned_at) or now
        team_id = holder_team.get(holder)
        in_team_period = now - first < TEAM_PERIOD and team_id is not None
        pool = [u for u in staff if u.id != holder and pending.get(u.id, 0) < MAX_PENDING]
        team_pool = [u for u in pool if u.team_id == team_id] if in_team_period else []

        pick: Optional[User] = None
        kind = "team"
        fresh_team = [u for u in team_pool if u.id not in tried]
        if fresh_team:
            pick = _rank(fresh_team, scores, pending)[0]
        else:
            kind = "company"
            fresh = [u for u in pool if u.id not in tried]
            if fresh:
                pick = _rank(fresh, scores, pending)[0]
            elif pool:
                # everyone had it: the best performer gets another go
                pick = _rank(pool, scores, pending)[0]
        if pick is None:
            # nobody free; the holder gets a fresh window
            lead.exchange_assigned_at = now
            result["stuck"] += 1
            continue

        db.add(LeadExchange(lead_id=lead.id, from_employee_id=holder, to_employee_id=pick.id, kind=kind))
        lead.assigned_to_id = pick.id
        lead.delegated_to_id = None
        lead.delegated_at = None
        lead.delegation_notes = None
        lead.exchange_assigned_at = now
        lead.exchange_first_at = first
        lead.exchange_count = (lead.exchange_count or 0) + 1
        had[lead.id].update({holder, pick.id})
        pending[pick.id] = pending.get(pick.id, 0) + 1
        pending[holder] = max(0, pending.get(holder, 0) - 1)
        touched.update({holder, pick.id})
        result[kind] += 1

    await db.flush()
    await _sync_reports(db, touched)
    return result


# ── junk ─────────────────────────────────────────────────────────────────────

async def _ni_people(db: AsyncSession, lead_ids: List[int]) -> Dict[int, Set[int]]:
    """Employees who marked each lead NI."""
    out: Dict[int, Set[int]] = defaultdict(set)
    if not lead_ids:
        return out
    for lead_id, caller in (
        await db.execute(
            select(LeadCallLog.lead_id, LeadCallLog.caller_id)
            .where(LeadCallLog.lead_id.in_(lead_ids), LeadCallLog.to_status == "ni", _is_dial())
            .distinct()
        )
    ).all():
        out[lead_id].add(caller)
    return out


def _open_lead():
    return (Lead.junk_at.is_(None), Lead.is_active.is_(True), Lead.is_onboarded.is_(False))


async def mark_junk(db: AsyncSession, now: Optional[datetime] = None) -> int:
    """NI leads that JUNK_NI_PEOPLE different employees marked NI become junk."""
    now = now or _now()
    candidates = (
        await db.execute(select(Lead.id).where(Lead.status == "ni", *_open_lead()))
    ).scalars().all()
    if not candidates:
        return 0
    people = await _ni_people(db, list(candidates))
    junk_ids = [lid for lid, who in people.items() if len(who) >= JUNK_NI_PEOPLE]
    if not junk_ids:
        return 0
    for lead in (await db.execute(select(Lead).where(Lead.id.in_(junk_ids)))).scalars().all():
        lead.junk_at = now
        lead.ni_marked_at = None
    await db.flush()
    return len(junk_ids)


async def _ni_clock(db: AsyncSession) -> None:
    """Stop the clock for leads no longer NI (or NR after the NI), onboarded or junk.
    Also: junk leads given out have no 14-hour clock (given before that rule too)."""
    for lead in (
        await db.execute(select(Lead).where(Lead.junk_given_at.is_not(None), Lead.exchange_assigned_at.is_not(None)))
    ).scalars().all():
        lead.exchange_assigned_at = None
    for lead in (
        await db.execute(
            select(Lead).where(
                Lead.ni_marked_at.is_not(None),
                or_(Lead.status.not_in(("ni", "nr")), Lead.is_onboarded.is_(True), Lead.junk_at.is_not(None)),
            )
        )
    ).scalars().all():
        lead.ni_marked_at = None


async def run_ni_exchange(db: AsyncSession, now: Optional[datetime] = None) -> Dict[str, int]:
    """Leads marked NI 24 hours ago (and still NI) go to someone new: team first."""
    now = now or _now()
    await _ni_clock(db)
    due = list(
        (
            await db.execute(
                select(Lead)
                .where(
                    Lead.ni_marked_at.is_not(None),
                    Lead.ni_marked_at <= now - NI_WAIT,
                    Lead.status.in_(("ni", "nr")),
                    *_open_lead(),
                )
                .order_by(Lead.ni_marked_at, Lead.id)
            )
        ).scalars().all()
    )
    result = {"checked": len(due), "team": 0, "company": 0, "moved": 0, "junk": 0, "waiting": 0}
    if not due:
        await db.flush()
        return result

    staff = await _sales_staff(db)
    by_id = {u.id: u for u in staff}
    scores = await _scores(db, staff)
    pending = await _pending(db, by_id)
    today_n = await _received_today(db, list(by_id), ("ni",))
    ids = [l.id for l in due]
    had = await _history(db, ids)
    said_ni = await _ni_people(db, ids)
    holders = {l.assigned_to_id for l in due if l.assigned_to_id}
    holder_team = dict(
        (await db.execute(select(User.id, User.team_id).where(User.id.in_(holders or {0})))).all()
    )
    touched: Set[int] = set()

    for lead in due:
        holder = lead.assigned_to_id
        tried = had[lead.id] | said_ni[lead.id] | {holder}
        fresh = [u for u in staff if u.id not in tried and pending.get(u.id, 0) < MAX_PENDING]
        if not fresh:
            lead.junk_at = now  # nobody new is left to try it
            lead.ni_marked_at = None
            result["junk"] += 1
            continue
        team_id = holder_team.get(holder)
        team_fresh = [u for u in fresh if team_id is not None and u.team_id == team_id]
        pool, where = (team_fresh, "team") if team_fresh else (fresh, "company")
        open_now = [u for u in pool if today_n[u.id] < NI_PER_DAY]
        if not open_now:
            result["waiting"] += 1  # everyone got enough today; next day
            continue
        pick = _rank(open_now, scores, pending)[0]
        db.add(LeadExchange(lead_id=lead.id, from_employee_id=holder, to_employee_id=pick.id, kind="ni"))
        lead.assigned_to_id = pick.id
        lead.delegated_to_id = None
        lead.delegated_at = None
        lead.delegation_notes = None
        lead.status = "fup"  # a fresh try with the new holder
        lead.ni_marked_at = None  # starts again when the new holder marks it NI
        lead.exchange_count = (lead.exchange_count or 0) + 1
        had[lead.id].update({holder, pick.id})
        today_n[pick.id] += 1
        touched.update({holder, pick.id})
        result[where] += 1
        result["moved"] += 1

    await db.flush()
    await _sync_reports(db, touched)
    return result


def _joined(u: User) -> date:
    if u.joining_date:
        return u.joining_date
    created = _aware(u.created_at) or _now()
    return created.date()


async def new_joiners(db: AsyncSession) -> List[User]:
    today, _, _ = get_dhaka_date_and_time()
    cutoff = today - timedelta(days=NEW_JOINER_DAYS)
    return [u for u in await _sales_staff(db) if _joined(u) >= cutoff]


async def junk_pool(db: AsyncSession, limit: Optional[int] = None) -> List[Lead]:
    stmt = (
        select(Lead)
        .where(Lead.junk_at.is_not(None), Lead.junk_given_at.is_(None), Lead.is_active.is_(True))
        .order_by(Lead.junk_at, Lead.id)
    )
    if limit:
        stmt = stmt.limit(limit)
    return list((await db.execute(stmt)).scalars().all())


async def _received_today(db: AsyncSession, ids: List[int], kinds: Sequence[str]) -> Counter:
    today, _, _ = get_dhaka_date_and_time()
    start = datetime(today.year, today.month, today.day, tzinfo=timezone(timedelta(hours=6)))
    if not ids:
        return Counter()
    rows = (
        await db.execute(
            select(LeadExchange.to_employee_id, func.count(LeadExchange.id))
            .where(
                LeadExchange.to_employee_id.in_(ids),
                LeadExchange.kind.in_(tuple(kinds)),
                LeadExchange.created_at >= start,
            )
            .group_by(LeadExchange.to_employee_id)
        )
    ).all()
    return Counter({emp: n for emp, n in rows})


async def _given_today(db: AsyncSession, ids: List[int]) -> Counter:
    return await _received_today(db, ids, ("junk", "junk_admin"))


async def give_junk(
    db: AsyncSession,
    people: List[User],
    kind: str,
    by_id: Optional[int] = None,
    count: Optional[int] = None,
    per_day: Optional[int] = None,
    now: Optional[datetime] = None,
) -> Dict[int, int]:
    """Share junk leads one by one among `people` (fewest given today first). Returns {employee: leads}."""
    now = now or _now()
    if not people:
        return {}
    pool = await junk_pool(db, count)
    today_n = await _given_today(db, [u.id for u in people])
    given: Dict[int, int] = defaultdict(int)
    touched: Set[int] = set()
    for lead in pool:
        open_people = [u for u in people if per_day is None or today_n[u.id] < per_day]
        if not open_people:
            break
        who = min(open_people, key=lambda u: (today_n[u.id], u.id))
        if lead.assigned_to_id == who.id and len(open_people) > 1:
            who = min((u for u in open_people if u.id != who.id), key=lambda u: (today_n[u.id], u.id))
        db.add(LeadExchange(lead_id=lead.id, from_employee_id=lead.assigned_to_id, to_employee_id=who.id, kind=kind, by_id=by_id))
        touched.update({lead.assigned_to_id, who.id})
        lead.assigned_to_id = who.id
        lead.delegated_to_id = None
        lead.delegated_at = None
        lead.delegation_notes = None
        lead.status = "fup"  # a fresh start with the new joiner
        lead.junk_given_at = now  # shows in the Reassigned Lead box, not New Assignment
        lead.exchange_assigned_at = None  # no 14-hour dial rule
        today_n[who.id] += 1
        given[who.id] += 1
    await db.flush()
    await _sync_reports(db, touched)
    return dict(given)


async def _sync_reports(db: AsyncSession, employees: Set[int]) -> None:
    if not employees:
        return
    today, _, _ = get_dhaka_date_and_time()
    repo = ReportRepository(db)
    for emp in employees:
        if emp:
            report = await repo.get_or_create(emp, today)
            await sync_live_lead_counts_to_report(db, emp, report)


# ── one full run (background loop and admin "Run now") ──────────────────────

async def run_all(db: AsyncSession) -> Dict[str, Any]:
    global _last
    async with _lock:
        started = _now()
        try:
            out: Dict[str, Any] = {"ok": True, "error": None}
            out["exchange"] = await run_exchange(db, started)
            out["junk_marked"] = await mark_junk(db, started)
            ni = await run_ni_exchange(db, started)
            out["ni_exchange"] = ni
            out["junk_marked"] += ni["junk"]
            joiners = await new_joiners(db)
            given = await give_junk(db, joiners, "junk", per_day=JUNK_PER_DAY, now=started)
            out["junk_given"] = sum(given.values())
            await db.commit()
        except Exception:
            await db.rollback()
            logger.exception("Lead Exchange run failed")
            out = {"ok": False, "error": "Lead Exchange failed on the server. See the server log."}
        out["ran_at"] = started.isoformat()
        _last = out
        return out


async def exchange_loop() -> None:
    from app.db.session import AsyncSessionFactory

    await asyncio.sleep(45)
    while True:
        try:
            async with AsyncSessionFactory() as db:
                await run_all(db)
        except Exception:
            logger.exception("Lead Exchange loop error")
        await asyncio.sleep(LOOP_MINUTES * 60)
