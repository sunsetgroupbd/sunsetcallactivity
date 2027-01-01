"""All assigned CRM leads (FB, Fair, Personal, ...): no network, CRM items are given directly."""
from __future__ import annotations

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.models.integration_secret import IntegrationSecret
from app.models.lead import Lead
from app.services import crm_assigned_service as svc
from app.services.lead_service import get_dhaka_date_and_time


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


def _item(crm_id: str, job_id, mobile="01712345678", name="Rahim Uddin", **extra):
    return {
        "id": crm_id,
        "lead_code": f"L{crm_id}",
        "name": name,
        "mobile": mobile,
        "source_name": "Facebook",
        "stage_name": "Follow Up",
        "project_name": "Purbachal Plot",
        "area_name": "Uttara",
        "assigned_sr_job_id": None if job_id is None else str(job_id),
        "assigned_sr_name": "Someone",
        "lead_date": "2026-03-05",
        "updated_at": "2026-12-30T10:00:00Z",
        "is_active": True,
        **extra,
    }


async def _by_crm(db, crm_id):
    return (await db.execute(select(Lead).where(Lead.crm_lead_id == crm_id))).scalar_one_or_none()


def test_source_and_stage_mapping():
    assert svc.map_source("Facebook Ads", False) == ("fb_lead", True)
    assert svc.map_source("Reference", False) == ("reference", True)
    assert svc.map_source("Cold Call", False) == ("cold_lead", True)
    assert svc.map_source("Website", False) == ("cold_lead", False)
    assert svc.map_source("Website", True) == ("fair_lead", True)
    assert svc.map_stage("High Potential") == "hp"
    assert svc.map_stage("Potential") == "p"
    assert svc.map_stage("Follow Up") == "fup"
    assert svc.map_stage("Not Interested") == "ni"
    assert svc.map_stage("Not Reachable") == "nr"
    assert svc.map_stage("HP") == "hp"
    assert svc.map_stage(None) == "fup"
    assert svc.is_new_assignment_stage("New Assignment")


@pytest.mark.asyncio
async def test_old_leads_added_with_crm_date_stage_and_no_timer(no_commit, db, employee_user):
    today, _, _ = get_dhaka_date_and_time()
    out = await svc.save_assigned(
        db,
        [
            _item("o1", employee_user.id),
            _item("o2", employee_user.id, mobile="01812345678", source_name="Personal", stage_name="High Potential"),
            _item("o3", employee_user.id, mobile="01912345678", stage_name="New Assignment"),
            _item("o4", 99999, mobile="01612345678"),  # no such employee
            _item("o5", employee_user.id, mobile="01512345678", is_active=False),  # deleted before we saw it
            _item("o1", employee_user.id),  # twice in one page
        ],
    )
    assert (out["created"], out["new_assignment"], [p["id"] for p in out["pending"]]) == (3, 1, ["o4"])
    # a New Assignment lead: its own box, stage new, today's date, 14 hours to dial from now
    n = await _by_crm(db, "o3")
    assert (n.source, n.status, n.lead_date) == ("new_assignment", "new", today)
    assert n.exchange_first_at is not None and n.exchange_assigned_at is not None
    a = await _by_crm(db, "o1")
    assert (a.source, a.status, a.lead_date, a.exchange_first_at, a.crm_sr_job_id) == (
        "fb_lead", "fup", date(2026, 3, 5), None, str(employee_user.id)
    )
    b = await _by_crm(db, "o2")
    assert (b.source, b.status) == ("personal", "hp")
    assert await _by_crm(db, "o5") is None
    assert a.lead_date < today


@pytest.mark.asyncio
async def test_lead_typed_in_by_hand_is_linked_not_added(no_commit, db, employee_user, employee_user_2):
    today, _, _ = get_dhaka_date_and_time()
    mine = Lead(name="Typed", phone="+8801712345678", source="reference", status="p", assigned_to_id=employee_user.id, lead_date=today)
    other = Lead(name="Other", phone="01812345678", source="personal", status="fup", assigned_to_id=employee_user_2.id, lead_date=today)
    db.add_all([mine, other])
    await db.flush()
    out = await svc.save_assigned(
        db, [_item("m1", employee_user.id), _item("m2", employee_user.id, mobile="01812345678")]
    )
    assert (out["linked"], out["created"]) == (1, 1)
    await db.refresh(mine)
    # linked: stage stays, the source box follows the CRM (Facebook)
    assert (mine.crm_lead_id, mine.status, mine.source, mine.crm_project) == ("m1", "p", "fb_lead", "Purbachal Plot")
    # the same number with another employee is not theirs to link
    await db.refresh(other)
    assert other.crm_lead_id is None


@pytest.mark.asyncio
async def test_deleted_in_crm_is_hidden_and_comes_back(no_commit, db, employee_user):
    await svc.save_assigned(db, [_item("d1", employee_user.id)])
    out = await svc.save_assigned(db, [_item("d1", employee_user.id, is_active=False)])
    lead = await _by_crm(db, "d1")
    assert out["hidden"] == 1 and (lead.is_active, lead.crm_hidden) == (False, True)
    # active again in the CRM: shown again
    out = await svc.save_assigned(db, [_item("d1", employee_user.id)])
    await db.refresh(lead)
    assert out["shown"] == 1 and (lead.is_active, lead.crm_hidden) == (True, False)


@pytest.mark.asyncio
async def test_moved_in_crm_moves_here_but_lead_exchange_move_stays(no_commit, db, employee_user, employee_user_2):
    await svc.save_assigned(db, [_item("t1", employee_user.id), _item("t2", employee_user.id, mobile="01812345678")])
    t2 = await _by_crm(db, "t2")
    t2.assigned_to_id = employee_user_2.id  # Lead Exchange moved it; the CRM still says employee 1
    t2.status = "hp"
    await db.flush()

    out = await svc.save_assigned(db, [_item("t1", employee_user_2.id), _item("t2", employee_user.id, mobile="01812345678")])
    t1 = await _by_crm(db, "t1")
    await db.refresh(t2)
    assert out["moved"] == 1
    assert t1.assigned_to_id == employee_user_2.id and t1.crm_sr_job_id == str(employee_user_2.id)
    assert t2.assigned_to_id == employee_user_2.id and t2.status == "hp"


@pytest.mark.asyncio
async def test_source_changed_in_crm_moves_the_box(no_commit, db, employee_user):
    """Added as Cold, then the CRM says Lead Fair: it goes to Fair leads (also when the name was already updated)."""
    await svc.save_assigned(db, [_item("s1", employee_user.id, source_name="Cold Call")])
    lead = await _by_crm(db, "s1")
    assert lead.source == "cold_lead"
    out = await svc.save_assigned(db, [_item("s1", employee_user.id, source_name="Lead Fair")])
    await db.refresh(lead)
    assert (lead.source, lead.crm_source, out["source_changed"]) == ("fair_lead", "Lead Fair", 1)
    # the case seen live: the name was updated earlier but the box was not
    lead.source = "cold_lead"
    await db.flush()
    await svc.save_assigned(db, [_item("s1", employee_user.id, source_name="Lead Fair")])
    await db.refresh(lead)
    assert lead.source == "fair_lead"
    # a New Assignment lead not called yet stays in New Assignment
    lead.source = "new_assignment"
    await db.flush()
    await svc.save_assigned(db, [_item("s1", employee_user.id, source_name="Personal")])
    await db.refresh(lead)
    assert lead.source == "new_assignment"


@pytest.mark.asyncio
async def test_new_assignment_follows_crm_until_called(no_commit, db, employee_user, employee_user_2):
    await svc.save_assigned(db, [_item("n1", employee_user.id, stage_name="New Assignment")])
    lead = await _by_crm(db, "n1")
    # the CRM gave it to someone else before it was called: it moves
    await svc.save_assigned(db, [_item("n1", employee_user_2.id, stage_name="New Assignment")])
    await db.refresh(lead)
    assert lead.assigned_to_id == employee_user_2.id
    # Lead Exchange moved it to employee 1; the CRM still says employee 2: it stays with employee 1
    lead.assigned_to_id = employee_user.id
    lead.exchange_count = 1
    lead.crm_sr_job_id = str(employee_user_2.id)
    await db.flush()
    await svc.save_assigned(db, [_item("n1", employee_user_2.id, stage_name="New Assignment")])
    await db.refresh(lead)
    assert lead.assigned_to_id == employee_user.id


@pytest.mark.asyncio
async def test_lead_without_employee_is_tried_again(no_commit, db, employee_user, monkeypatch):
    """The CRM sends an unmatched lead once; it is kept aside and added when the employee exists."""
    from app.services.crm_assignment_service import CrmError

    monkeypatch.setattr(svc, "PAGE_SIZE", 2)
    client = _Client({1: [_item("w1", 424242)]})
    out = await svc._pull(db, client, "token", {}, CrmError)
    assert (out["created"], out["waiting"], out["unmatched"][0]["job_id"]) == (0, 1, "424242")
    assert await _by_crm(db, "w1") is None

    # the Employee ID is fixed here; the CRM sends nothing new (updated_since), the lead still comes
    monkeypatch.setattr(svc, "employee_id", lambda job: employee_user.id if str(job) == "424242" else None)
    out = await svc._pull(db, client, "token", {}, CrmError)
    assert (out["created"], out["waiting"]) == (1, 0)
    assert (await _by_crm(db, "w1")).assigned_to_id == employee_user.id


class _Res:
    def __init__(self, body):
        self.status_code = 200
        self._body = body

    def json(self):
        return self._body


class _Client:
    """Two pages the first time; with updated_since, nothing new."""

    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    async def get(self, path, params=None, headers=None):
        self.calls.append(dict(params or {}))
        if params.get("updated_since"):
            return _Res({"items": [], "total": 0})
        return _Res({"items": self.pages.get(params["page"], []), "total": 201})


@pytest.mark.asyncio
async def test_pull_pages_then_only_changes(no_commit, db, employee_user, monkeypatch):
    monkeypatch.setattr(svc, "PAGE_SIZE", 2)
    page1 = [_item("p1", employee_user.id), _item("p2", employee_user.id, mobile="01812345678")]
    page2 = [_item("p3", employee_user.id, mobile="01912345678", updated_at="2026-12-31T08:00:00Z")]
    client = _Client({1: page1, 2: page2})
    from app.services.crm_assignment_service import CrmError

    out = await svc._pull(db, client, "token", {}, CrmError)
    assert out["created"] == 3 and out["first_run"] is True
    assert [c["page"] for c in client.calls] == [1, 2]
    cursor = await db.get(IntegrationSecret, svc.CURSOR_NAME)
    assert datetime.fromisoformat(cursor.value) == datetime(2026, 12, 31, 8, tzinfo=timezone.utc)

    out = await svc._pull(db, client, "token", {}, CrmError)
    assert out["first_run"] is False and client.calls[-1]["updated_since"] == cursor.value


@pytest.mark.asyncio
async def test_run_sync_uses_one_api_and_falls_back(no_commit, db, employee_user, monkeypatch):
    """Normally only /leads/assigned is read; if it fails, New Assignment keeps new leads coming."""
    from app.services import crm_assignment_service as crm

    async def no_fairs(token=None):
        return []

    new_assignment_calls = []

    async def new_assignment(token=None):
        new_assignment_calls.append(1)
        return []

    async def assigned_ok(db_, token, fair_ids):
        return {"received": 5, "created": 2, "linked": 1, "moved": 1, "hidden": 0, "shown": 0, "source_changed": 0,
                "invalid": 0, "unmatched": []}

    monkeypatch.setattr(crm, "fetch_fairs", no_fairs)
    monkeypatch.setattr(crm, "fetch_new_assignment_leads", new_assignment)
    monkeypatch.setattr(svc, "sync_assigned", assigned_ok)
    out = await crm.run_sync(db)
    assert (out["ok"], out["mode"], out["received"], out["created"], out["updated"]) == (True, "assigned", 5, 2, 2)
    assert new_assignment_calls == []

    async def assigned_down(db_, token, fair_ids):
        raise crm.CrmError("CRM did not send the assigned leads (500).")

    async def keep():
        return None

    monkeypatch.setattr(db, "rollback", keep)
    monkeypatch.setattr(svc, "sync_assigned", assigned_down)
    out = await crm.run_sync(db)
    assert (out["ok"], out["mode"]) == (True, "new_assignment") and "500" in out["assigned_error"]
    assert new_assignment_calls == [1]
