"""Lead Exchange (New Assignment not dialed in 14 h), NI Exchange (30 days) and Junk leads."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.security import hash_password
from app.models.lead import Lead, LeadCallLog, LeadExchange
from app.models.team import Team
from app.models.user import User, UserRole
from app.services import crm_assignment_service as crm
from app.services import lead_exchange_service as ex
from tests.conftest import admin_headers

NOW = datetime.now(timezone.utc)


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.fixture(autouse=True)
def no_crm_fairs(monkeypatch):
    async def none(token=None):
        return []

    monkeypatch.setattr(crm, "fetch_fairs", none)


async def _user(db, n: int, team: Team | None, active: bool = True) -> User:
    u = User(
        id=20260000 + n, full_name=f"Emp {n}", email=f"e{n}@x.com", username=f"e{n}",
        password_hash=hash_password("EmpPass123"), role=UserRole.EMPLOYEE, is_active=active,
        team_id=team.id if team else None,
    )
    db.add(u)
    await db.flush()
    return u


async def _dials(db, caller: User, n: int, to_status: str = "hp") -> None:
    """Give `caller` a call history (for the performance score)."""
    lead = Lead(name="x", phone=f"0171{caller.id % 10000:04d}{n:03d}"[:11], source="cold_lead", status="fup",
                assigned_to_id=caller.id, lead_date=date.today())
    db.add(lead)
    await db.flush()
    for _ in range(n):
        db.add(LeadCallLog(lead_id=lead.id, caller_id=caller.id, to_status=to_status, called_at=NOW - timedelta(days=1)))
    await db.flush()


async def _new_assignment(db, holder: User, crm_id: str = "c1", hours_ago: float = 15, first_days_ago: float = 0) -> Lead:
    lead = Lead(
        name="Rahim", phone="01712345678", source="new_assignment", status="new", assigned_to_id=holder.id,
        lead_date=date.today(), crm_lead_id=crm_id,
        exchange_assigned_at=NOW - timedelta(hours=hours_ago),
        exchange_first_at=NOW - timedelta(days=first_days_ago, hours=hours_ago),
    )
    db.add(lead)
    await db.flush()
    return lead


@pytest.mark.asyncio
async def test_not_dialed_in_14h_goes_to_best_in_team(db, no_commit):
    a, b = Team(name="A"), Team(name="B")
    db.add_all([a, b])
    await db.flush()
    holder = await _user(db, 1, a)
    good = await _user(db, 2, a)
    weak = await _user(db, 3, a)
    other_team = await _user(db, 4, b)
    await _user(db, 5, a, active=False)
    await _dials(db, good, 10, "hp")
    await _dials(db, weak, 10, "nr")
    await _dials(db, other_team, 10, "hp")

    lead = await _new_assignment(db, holder)
    fresh = await _new_assignment(db, holder, crm_id="c2", hours_ago=2)  # still has time
    dialed = await _new_assignment(db, holder, crm_id="c3")
    dialed.last_called_at = NOW - timedelta(hours=1)  # NR counts as a dial
    await db.flush()

    out = await ex.run_exchange(db, NOW)
    assert out["team"] == 1 and out["company"] == 0
    assert lead.assigned_to_id == good.id and lead.exchange_count == 1
    assert fresh.assigned_to_id == holder.id and dialed.assigned_to_id == holder.id
    log = (await db.execute(select(LeadExchange).where(LeadExchange.lead_id == lead.id))).scalar_one()
    assert (log.from_employee_id, log.to_employee_id, log.kind) == (holder.id, good.id, "team")

    # 14 hours later, still not dialed: next in the team who has not had it
    out = await ex.run_exchange(db, NOW + timedelta(hours=14, minutes=1))
    assert lead.assigned_to_id == weak.id

    # The CRM still says the first holder: the exchange is kept
    item = {"id": "c1", "name": "Rahim", "mobile": "01712345678", "assigned_sr_job_id": str(holder.id)}
    await crm.save_leads(db, [item])
    assert lead.assigned_to_id == weak.id


@pytest.mark.asyncio
async def test_after_a_week_goes_company_wide(db, no_commit):
    a, b = Team(name="A"), Team(name="B")
    db.add_all([a, b])
    await db.flush()
    holder = await _user(db, 1, a)
    teammate = await _user(db, 2, a)
    outsider = await _user(db, 3, b)
    await _dials(db, teammate, 10, "nr")
    await _dials(db, outsider, 10, "hp")

    lead = await _new_assignment(db, holder, first_days_ago=8)
    out = await ex.run_exchange(db, NOW)
    assert out["company"] == 1 and lead.assigned_to_id == outsider.id


@pytest.mark.asyncio
async def test_junk_lead_goes_to_new_joiner(db, no_commit):
    old_hands = []
    for n in range(1, 4):
        u = await _user(db, n, None)
        u.created_at = NOW - timedelta(days=200)
        old_hands.append(u)
    joiner = await _user(db, 30, None)  # added today = new joiner
    await db.flush()
    lead = Lead(name="Tired", phone="01799999999", source="fb_lead", status="ni", assigned_to_id=old_hands[0].id,
                lead_date=date.today(), ni_since=NOW)
    db.add(lead)
    await db.flush()
    for u in old_hands[:2]:
        db.add(LeadCallLog(lead_id=lead.id, caller_id=u.id, to_status="ni", called_at=NOW))
        db.add(LeadCallLog(lead_id=lead.id, caller_id=u.id, to_status="ni", called_at=NOW))
    await db.flush()
    assert await ex.mark_junk(db, NOW) == 0  # NI from 2 people only

    db.add(LeadCallLog(lead_id=lead.id, caller_id=old_hands[2].id, to_status="ni", called_at=NOW))
    await db.flush()
    assert await ex.mark_junk(db, NOW) == 1
    given = await ex.give_junk(db, await ex.new_joiners(db), "junk", per_day=ex.JUNK_PER_DAY, now=NOW)
    assert given == {joiner.id: 1}
    assert lead.assigned_to_id == joiner.id and lead.status == "fup" and lead.junk_given_at is not None
    assert await ex.mark_junk(db, NOW) == 0  # not junked twice


async def _ni_lead(db, holder: User, days_ago: float) -> Lead:
    lead = Lead(name="Karim", phone="01788888888", source="fb_lead", status="ni", assigned_to_id=holder.id,
                lead_date=date.today(), ni_since=NOW - timedelta(days=days_ago))
    db.add(lead)
    await db.flush()
    db.add(LeadCallLog(lead_id=lead.id, caller_id=holder.id, to_status="ni", called_at=NOW - timedelta(days=days_ago)))
    await db.flush()
    return lead


@pytest.mark.asyncio
async def test_ni_after_30_days_goes_to_best_in_company(db, no_commit):
    a, b = Team(name="A"), Team(name="B")
    db.add_all([a, b])
    await db.flush()
    holder = await _user(db, 1, a)
    good = await _user(db, 2, b)
    weak = await _user(db, 3, a)
    await _dials(db, good, 10, "hp")
    await _dials(db, weak, 10, "nr")
    fresh = await _ni_lead(db, holder, 10)
    due = await _ni_lead(db, holder, 31)
    due.phone = "01788888889"

    out = await ex.run_ni_exchange(db, NOW)
    assert out["moved"] == 1
    assert fresh.assigned_to_id == holder.id  # only 10 days NI
    assert due.assigned_to_id == good.id and due.status == "fup" and due.exchange_count == 1
    assert due.ni_since == NOW  # 30 days again with the new holder
    row = (await db.execute(select(LeadExchange).where(LeadExchange.lead_id == due.id))).scalar_one()
    assert row.kind == "ni" and row.from_employee_id == holder.id


@pytest.mark.asyncio
async def test_ni_with_nobody_new_left_becomes_junk(db, no_commit):
    holder = await _user(db, 1, None)
    lead = await _ni_lead(db, holder, 31)
    out = await ex.run_ni_exchange(db, NOW)
    assert out == {"checked": 1, "moved": 0, "junk": 1, "waiting": 0}
    assert lead.junk_at is not None and lead.assigned_to_id == holder.id


@pytest.mark.asyncio
async def test_old_ni_leads_start_their_clock_now(db, no_commit):
    holder = await _user(db, 1, None)
    await _user(db, 2, None)
    lead = Lead(name="Old", phone="01777777777", source="fb_lead", status="ni", assigned_to_id=holder.id,
                lead_date=date.today() - timedelta(days=200))
    db.add(lead)
    await db.flush()
    out = await ex.run_ni_exchange(db, NOW)
    assert out["moved"] == 0 and lead.ni_since == NOW and lead.assigned_to_id == holder.id


@pytest.mark.asyncio
async def test_admin_endpoints(client: AsyncClient, db, no_commit, admin_user, employee_user):
    ah = await admin_headers(client, admin_user)
    lead = Lead(name="J", phone="01788888888", source="cold_lead", status="ni", assigned_to_id=employee_user.id,
                lead_date=date.today(), junk_at=NOW)
    db.add(lead)
    await db.flush()
    r = await client.get("/api/v1/lead-exchange/summary", headers=ah)
    assert r.status_code == 200 and r.json()["junk_pool"] == 1 and r.json()["rules"]["dial_hours"] == 14
    r = await client.get("/api/v1/lead-exchange/junk", headers=ah)
    assert r.status_code == 200 and [x["id"] for x in r.json()["waiting"]] == [lead.id] and r.json()["given"] == []
    assert (await client.post("/api/v1/lead-exchange/run", headers=ah)).json()["ok"] is True
    r = await client.post("/api/v1/lead-exchange/junk/assign", json={"employee_ids": [99999999]}, headers=ah)
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_leads_from_before_start_their_clock_now(db, no_commit):
    holder = await _user(db, 1, None)
    await _user(db, 2, None)
    old = Lead(name="Old", phone="01711111111", source="new_assignment", status="new", assigned_to_id=holder.id,
               lead_date=date.today())
    called = Lead(name="Called", phone="01722222222", source="new_assignment", status="new", assigned_to_id=holder.id,
                  lead_date=date.today(), last_called_at=NOW - timedelta(days=2))
    db.add_all([old, called])
    await db.flush()
    out = await ex.run_exchange(db, NOW)
    assert out["started"] == 2 and out["team"] + out["company"] == 0
    # 15 hours on: the undialed one moves, the one already dialed (NR) stays
    out = await ex.run_exchange(db, NOW + timedelta(hours=15))
    assert out["company"] == 1 and old.assigned_to_id != holder.id and called.assigned_to_id == holder.id
