"""New Assignment leads pulled from the Sunset CRM (no network: CRM items are given directly)."""
from __future__ import annotations

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.call_activity import CallActivityEntry
from app.models.lead import Lead
from app.models.report import DailyActivityReport
from app.services import crm_assignment_service as crm
from app.services.lead_service import crm_source_to_lead_source
from tests.conftest import admin_headers, emp_headers


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)

    # everything here runs in one test transaction: a rollback (after the assigned API "fails")
    # would wipe the test's own users
    async def keep():
        return None

    monkeypatch.setattr(db, "rollback", keep)


@pytest.fixture(autouse=True)
def no_crm_fairs(monkeypatch):
    """Never call the real CRM for fairs in tests."""

    async def none(token=None):
        return []

    monkeypatch.setattr(crm, "fetch_fairs", none)


@pytest.fixture(autouse=True)
def no_crm_assigned(monkeypatch):
    """The all-assigned-leads API "fails" here, so run_sync uses the New Assignment API (the fallback);
    the assigned sync itself is covered in test_crm_assigned.py."""
    from app.services import crm_assigned_service

    async def unavailable(db, token, fair_ids):
        raise crm.CrmError("not used in these tests")

    monkeypatch.setattr(crm_assigned_service, "sync_assigned", unavailable)


def _item(crm_id: str, job_id, mobile="01712345678", name="Rahim Uddin", **extra):
    return {
        "id": crm_id,
        "lead_code": f"L{crm_id}",
        "name": name,
        "mobile": mobile,
        "source_name": "Facebook",
        "project_name": "Purbachal Plot",
        "area_name": "Uttara",
        "assigned_sr_job_id": None if job_id is None else str(job_id),
        "assigned_sr_name": "Someone",
        **extra,
    }


def test_crm_source_to_category():
    assert crm_source_to_lead_source("Facebook") == "fb_lead"
    assert crm_source_to_lead_source("FB Ads") == "fb_lead"
    assert crm_source_to_lead_source("Lead Fair") == "fair_lead"
    assert crm_source_to_lead_source("Referral") == "reference"
    assert crm_source_to_lead_source("Personal") == "personal"
    assert crm_source_to_lead_source("Website") == "cold_lead"
    assert crm_source_to_lead_source(None) == "cold_lead"


async def _leads(db):
    return list((await db.execute(select(Lead).where(Lead.source == "new_assignment"))).scalars().all())


@pytest.mark.asyncio
async def test_save_matches_job_id_and_skips_unknown(no_commit, db, employee_user, employee_user_2):
    out = await crm.save_leads(
        db,
        [
            _item("a1", employee_user.id, mobile="+8801712345678"),
            _item("a2", employee_user_2.id, mobile="01812345678", name=""),
            _item("a3", 99999999),  # nobody has this Employee ID
            _item("a4", None),  # not assigned to anyone
        ],
    )
    assert out["created"] == 2 and out["updated"] == 0
    assert [u["job_id"] for u in out["unmatched"]] == ["99999999", None]

    leads = {l.crm_lead_id: l for l in await _leads(db)}
    assert set(leads) == {"a1", "a2"}
    a1 = leads["a1"]
    assert (a1.assigned_to_id, a1.status, a1.phone) == (employee_user.id, "new", "01712345678")
    assert (a1.crm_lead_code, a1.crm_source, a1.crm_project, a1.crm_area) == ("La1", "Facebook", "Purbachal Plot", "Uttara")
    assert leads["a2"].name == ""

    # The same items again: nothing new; a name sent later fills the empty one
    out = await crm.save_leads(db, [_item("a1", employee_user.id), _item("a2", employee_user_2.id, mobile="01812345678", name="Karim")])
    assert out["created"] == 0 and out["updated"] == 1
    assert len(await _leads(db)) == 2
    await db.refresh(leads["a2"])
    assert leads["a2"].name == "Karim"


@pytest.mark.asyncio
async def test_crm_reassign_moves_only_uncalled_leads(no_commit, db, employee_user, employee_user_2):
    await crm.save_leads(db, [_item("b1", employee_user.id), _item("b2", employee_user.id, mobile="01912345678")])
    b1, b2 = sorted(await _leads(db), key=lambda l: l.crm_lead_id)
    b2.status = "hp"  # already called
    await db.flush()

    await crm.save_leads(db, [_item("b1", employee_user_2.id), _item("b2", employee_user_2.id, mobile="01912345678")])
    await db.refresh(b1)
    await db.refresh(b2)
    assert b1.assigned_to_id == employee_user_2.id
    assert b2.assigned_to_id == employee_user.id


@pytest.mark.asyncio
async def test_call_page_counts_calls_and_report_row(client: AsyncClient, no_commit, db, employee_user):
    await crm.save_leads(
        db, [_item("c1", employee_user.id), _item("c2", employee_user.id, mobile="01912345678", source_name="Lead Fair")]
    )
    eh = await emp_headers(client, employee_user)

    r = await client.get("/api/v1/leads-workflow/summary", headers=eh)
    na = r.json()["new_assignment"]
    assert (na["new"], na["total"]) == (2, 2)

    r = await client.get("/api/v1/leads-workflow?source=new_assignment&status=new", headers=eh)
    body = r.json()
    rows = body.get("items") or body.get("leads") or []
    assert len(rows) == 2 and rows[0]["crm_project"] == "Purbachal Plot"

    c1, c2 = sorted(await _leads(db), key=lambda l: l.crm_lead_id)
    # "new" is not a call result
    r = await client.post(f"/api/v1/leads-workflow/{c1.id}/call-outcome", json={"new_status": "new", "notes": "x"}, headers=eh)
    assert r.status_code == 422
    # Not reached: stays New
    r = await client.post(f"/api/v1/leads-workflow/{c1.id}/call-outcome", json={"new_status": "nr"}, headers=eh)
    assert r.status_code == 200 and r.json()["status"] == "new"
    r = await client.post(
        f"/api/v1/leads-workflow/{c2.id}/call-outcome", json={"new_status": "hp", "notes": "Will visit Friday"}, headers=eh
    )
    # Connected: leaves New Assignment for its own category (CRM source "Lead Fair" -> Fair Lead)
    assert r.status_code == 200 and (r.json()["status"], r.json()["source"]) == ("hp", "fair_lead")
    await db.refresh(c1)
    assert c1.source == "new_assignment"

    r = await client.get("/api/v1/leads-workflow/summary", headers=eh)
    summary = r.json()
    assert (summary["new_assignment"]["new"], summary["new_assignment"]["total"]) == (1, 1)
    assert (summary["fair_lead"]["hp"], summary["fair_lead"]["total"]) == (1, 1)

    report = (
        await db.execute(select(DailyActivityReport).where(DailyActivityReport.employee_id == employee_user.id))
    ).scalars().first()
    entry = (
        await db.execute(
            select(CallActivityEntry).where(
                CallActivityEntry.report_id == report.id, CallActivityEntry.lead_category == "new_assignment"
            )
        )
    ).scalars().first()
    # Both calls were made while the leads were New Assignment; one lead is still there
    assert entry is not None
    assert (entry.till_today_status, entry.total_dialed, entry.total_connected, entry.lead_status_hp) == (1, 2, 1, 1)
    fair_entry = (
        await db.execute(
            select(CallActivityEntry).where(
                CallActivityEntry.report_id == report.id, CallActivityEntry.lead_category == "fair_leads"
            )
        )
    ).scalars().first()
    assert fair_entry is not None and fair_entry.till_today_status == 1


@pytest.mark.asyncio
async def test_sync_endpoints_and_saved_token(
    client: AsyncClient, no_commit, admin_user, employee_user, monkeypatch
):
    eh = await emp_headers(client, employee_user)
    assert (await client.get("/api/v1/crm-assignments/status", headers=eh)).status_code == 403
    assert (await client.put("/api/v1/crm-assignments/token", json={"token": "x" * 40}, headers=eh)).status_code == 403

    ah = await admin_headers(client, admin_user)
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_JOB_ID", "")
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_PASSWORD", "")
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_TOKEN", "")
    r = await client.get("/api/v1/crm-assignments/status", headers=ah)
    assert r.status_code == 200 and r.json()["configured"] is False
    r = await client.post("/api/v1/crm-assignments/sync", headers=ah)
    assert r.json()["ok"] is False

    # A token the CRM refuses is not saved
    async def refuse(token):
        raise crm.CrmError("The CRM did not accept this token.")

    monkeypatch.setattr(crm, "check_token", refuse)
    r = await client.put("/api/v1/crm-assignments/token", json={"token": "bad" * 10}, headers=ah)
    assert r.status_code == 422
    assert (await client.get("/api/v1/crm-assignments/status", headers=ah)).json()["configured"] is False

    used = []

    async def accept(token):
        return None

    async def fake_fetch(token=None):
        used.append(token)
        return [_item("d1", employee_user.id)]

    monkeypatch.setattr(crm, "check_token", accept)
    monkeypatch.setattr(crm, "fetch_new_assignment_leads", fake_fetch)
    r = await client.put("/api/v1/crm-assignments/token", json={"token": "Bearer " + "t" * 40}, headers=ah)
    assert r.status_code == 200 and r.json()["created"] == 1
    assert used == ["t" * 40]

    r = await client.get("/api/v1/crm-assignments/status", headers=ah)
    body = r.json()
    assert body["configured"] is True and body["connected_by"] == "settings"
    assert body["last"]["created"] == 1
    assert "t" * 40 not in r.text  # never sent back
    # The general settings API does not show it either
    r = await client.get("/api/v1/settings", headers=eh)
    assert "t" * 40 not in r.text

    assert (await client.delete("/api/v1/crm-assignments/token", headers=ah)).status_code == 200
    assert (await client.get("/api/v1/crm-assignments/status", headers=ah)).json()["configured"] is False


@pytest.mark.asyncio
async def test_employee_check_new_leads_reads_crm_once_a_minute(
    client: AsyncClient, no_commit, employee_user, monkeypatch
):
    eh = await emp_headers(client, employee_user)
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_JOB_ID", "")
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_PASSWORD", "")
    monkeypatch.setattr(crm.settings, "SUNSET_CRM_TOKEN", "")
    monkeypatch.setattr(crm, "_last_ok_at", 0.0)

    r = await client.post("/api/v1/crm-assignments/refresh", headers=eh)
    assert r.status_code == 200 and r.json()["ok"] is False  # not connected

    calls = []

    async def fake_fetch(token=None):
        calls.append(1)
        return [_item("e1", employee_user.id)]

    monkeypatch.setattr(crm.settings, "SUNSET_CRM_TOKEN", "test-token")
    monkeypatch.setattr(crm, "fetch_new_assignment_leads", fake_fetch)

    r = await client.post("/api/v1/crm-assignments/refresh", headers=eh)
    assert r.json() == {"ok": True, "skipped": False, "error": None}
    # Pressed again (by anyone) within a minute: the CRM is not read again
    r = await client.post("/api/v1/crm-assignments/refresh", headers=eh)
    assert r.json()["skipped"] is True
    assert len(calls) == 1

    # The lead is on the employee's Call page
    r = await client.get("/api/v1/leads-workflow/summary", headers=eh)
    assert r.json()["new_assignment"]["new"] == 1

    # A minute later it reads the CRM again
    monkeypatch.setattr(crm, "_last_ok_at", crm.time.monotonic() - 61)
    r = await client.post("/api/v1/crm-assignments/refresh", headers=eh)
    assert r.json()["skipped"] is False and len(calls) == 2


@pytest.mark.asyncio
async def test_crm_fairs_synced_and_given_to_leads(client: AsyncClient, no_commit, db, admin_user, employee_user):
    from app.models.fair import Fair

    fairs = [
        {"id": "c1", "name": "REHAB Fair", "description": "Winter housing fair",
         "start_date": "2026-12-20", "end_date": "2026-12-23", "is_active": True},
        {"id": "c2", "name": "Shemanto", "start_date": None, "end_date": None, "created_at": "2026-12-22T06:24:17"},
        {"id": "c3", "name": "FB Winter Ads", "source_name": "Facebook"},  # not a fair
    ]
    ids = await crm.save_fairs(db, fairs)
    assert set(ids) == {"c1", "c2"}
    rehab = await db.get(Fair, ids["c1"])
    assert rehab.description == "Winter housing fair" and str(rehab.end_date) == "2026-12-23"
    shemanto = await db.get(Fair, ids["c2"])
    assert str(shemanto.start_date) == "2026-12-22" == str(shemanto.end_date)  # no dates: day it was made

    await crm.save_leads(db, [_item("f1", employee_user.id, source_name="Lead Fair", campaign_id="c1")], ids)
    lead = (await db.execute(select(Lead).where(Lead.crm_lead_id == "f1"))).scalar_one()
    assert lead.fair_id == ids["c1"]

    # Renamed in the CRM: follows; removed from the CRM: hidden, not deleted
    fairs[0]["name"] = "REHAB Housing Fair"
    await crm.save_fairs(db, [fairs[0]])
    assert rehab.name == "REHAB Housing Fair" and shemanto.is_active is False

    # Name and dates are the CRM's; hiding it here is allowed
    ah = await admin_headers(client, admin_user)
    r = await client.put(f"/api/v1/fairs/{rehab.id}", json={"name": "Other"}, headers=ah)
    assert r.status_code == 400
    r = await client.put(f"/api/v1/fairs/{rehab.id}", json={"is_active": False}, headers=ah)
    assert r.status_code == 200 and r.json()["crm_id"] == "c1"
    assert (await client.delete(f"/api/v1/fairs/{rehab.id}", headers=ah)).status_code == 400
    await crm.save_fairs(db, [fairs[0]])
    await db.refresh(rehab)
    assert rehab.is_active is False  # the admin's Hide is kept
