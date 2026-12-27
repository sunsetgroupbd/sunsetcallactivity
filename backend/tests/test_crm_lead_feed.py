"""Lead feeds the Sunset CRM reads with the meeting feed key."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest
from httpx import AsyncClient

from app.models.lead import Lead, LeadCallLog, LeadExchange
from tests.conftest import admin_headers

NOW = datetime.now(timezone.utc)


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_crm_reads_exchanges_junk_and_dials(client: AsyncClient, db, no_commit, admin_user, employee_user):
    crm = Lead(name="Rahim", phone="01712345678", source="new_assignment", status="fup", assigned_to_id=employee_user.id,
               lead_date=date.today(), crm_lead_id="uuid-1", crm_lead_code="L000001")
    ours = Lead(name="Own", phone="01712345679", source="new_assignment", status="ni", assigned_to_id=employee_user.id,
                lead_date=date.today(), junk_at=NOW)
    junk = Lead(name="Tired", phone="01712345670", source="fb_lead", status="fup", assigned_to_id=employee_user.id,
                lead_date=date.today(), crm_lead_id="uuid-2", junk_at=NOW - timedelta(days=1), junk_given_at=NOW)
    moved = Lead(name="Moved", phone="01712345671", source="fb_lead", status="hp", assigned_to_id=employee_user.id,
                 lead_date=date.today(), crm_lead_id="uuid-3", crm_source="Facebook")  # first call moved it to FB
    db.add_all([crm, ours, junk, moved])
    await db.flush()
    db.add_all([
        LeadExchange(lead_id=crm.id, from_employee_id=admin_user.id, to_employee_id=employee_user.id, kind="team"),
        LeadExchange(lead_id=ours.id, from_employee_id=admin_user.id, to_employee_id=employee_user.id, kind="team"),
        LeadCallLog(lead_id=crm.id, caller_id=employee_user.id, to_status="nr", called_at=NOW, call_duration_seconds=0),
        LeadCallLog(lead_id=crm.id, caller_id=employee_user.id, to_status="fup", called_at=NOW, notes="[Lead Handover] x"),
        LeadCallLog(lead_id=ours.id, caller_id=employee_user.id, to_status="ni", called_at=NOW),
        LeadCallLog(lead_id=moved.id, caller_id=employee_user.id, to_status="hp", called_at=NOW),
    ])
    await db.flush()

    base = "/api/v1/integrations"
    assert (await client.get(f"{base}/lead-exchanges")).status_code == 401
    key = (await client.post(f"{base}/meeting-feed/key", headers=await admin_headers(client, admin_user))).json()["key"]
    h = {"X-API-Key": key}

    ex = (await client.get(f"{base}/lead-exchanges", headers=h)).json()
    assert ex["total"] == 1  # our own lead is not sent
    row = ex["items"][0]
    assert row["crm_lead_id"] == "uuid-1" and row["kind"] == "team"
    assert row["from_job_id"] == str(admin_user.id) and row["to_job_id"] == str(employee_user.id)

    j = (await client.get(f"{base}/junk-leads", headers={"Authorization": f"Bearer {key}"})).json()
    assert [x["crm_lead_id"] for x in j["items"]] == ["uuid-2"]
    assert j["items"][0]["status"] == "given" and j["items"][0]["holder_job_id"] == str(employee_user.id)

    d = (await client.get(f"{base}/lead-dials", headers=h, params={"employee_id": employee_user.id})).json()
    assert d["total"] == 2  # our own lead and the handover line are left out
    by_lead = {x["crm_lead_id"]: x for x in d["items"]}
    assert by_lead["uuid-1"]["result"] == "nr" and by_lead["uuid-1"]["crm_lead_code"] == "L000001"
    assert by_lead["uuid-3"]["result"] == "hp"  # still sent after it left New Assignment
    old = await client.get(f"{base}/lead-dials", headers=h, params={"date_from": "2025-01-01", "date_to": "2025-01-31"})
    assert old.json()["total"] == 0
    bad = await client.get(f"{base}/lead-dials", headers=h, params={"date_from": "2026-12-31", "date_to": "2026-01-01"})
    assert bad.status_code == 422
