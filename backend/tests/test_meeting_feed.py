"""Meeting feed the Sunset CRM reads (GET /integrations/meetings with an API key)."""
from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.models.lead import Lead
from app.models.outdoor_visit import OutdoorVisitLog
from tests.conftest import admin_headers, emp_headers

DAY = date(2026, 12, 20)


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_crm_reads_meetings_with_the_key(client: AsyncClient, db, no_commit, admin_user, employee_user):
    lead = Lead(
        name="Rahim Uddin", phone="01712345678", source="fb_lead", status="hp",
        assigned_to_id=employee_user.id, lead_date=DAY, crm_lead_id="uuid-1", crm_lead_code="L000097",
    )
    db.add(lead)
    await db.flush()
    db.add_all([
        OutdoorVisitLog(
            employee_id=employee_user.id, visit_date=DAY, visit_type="indoor", title="Rahim Uddin",
            departure_time="02:05 PM", return_time="02:50 PM", duration_minutes=45, status="completed",
            lead_id=lead.id, purpose="tb", client_count=2, guest_count=1,
        ),
        OutdoorVisitLog(
            employee_id=employee_user.id, visit_date=DAY, visit_type="team", departure_time="10:00 AM",
            duration_minutes=0, status="cancelled", cancel_reason="rescheduled",
        ),
        OutdoorVisitLog(employee_id=employee_user.id, visit_date=date(2026, 10, 1), visit_type="client_site", status="completed"),
    ])
    await db.flush()

    url = "/api/v1/integrations/meetings"
    q = {"date_from": "2026-12-01", "date_to": "2026-12-31"}
    assert (await client.get(url, params=q)).status_code == 401  # no key yet

    ah = await admin_headers(client, admin_user)
    eh = await emp_headers(client, employee_user)
    assert (await client.post("/api/v1/integrations/meeting-feed/key", headers=eh)).status_code == 403
    r = await client.post("/api/v1/integrations/meeting-feed/key", headers=ah)
    key = r.json()["key"]
    assert key.startswith("smk_") and r.json()["hint"] == key[-4:]
    status = (await client.get("/api/v1/integrations/meeting-feed", headers=ah)).json()
    assert status["configured"] is True and key not in str(status)

    assert (await client.get(url, params=q, headers={"X-API-Key": "wrong"})).status_code == 401
    r = await client.get(url, params=q, headers={"X-API-Key": key})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 2  # October one is outside the range
    indoor = next(m for m in body["items"] if m["type"] == "indoor")
    assert indoor["job_id"] == str(employee_user.id) and indoor["status"] == "done"
    assert indoor["start_time"] == "14:05" and indoor["end_time"] == "14:50" and indoor["duration_min"] == 45
    assert indoor["customer"]["crm_lead_id"] == "uuid-1" and indoor["customer"]["stage"] == "hp"
    assert indoor["clients"] == 2 and indoor["purpose"] == "tb"
    team = next(m for m in body["items"] if m["type"] == "team")
    assert team["status"] == "cancelled" and team["customer"] is None

    # Bearer works too; a new key stops the old one
    assert (await client.get(url, params=q, headers={"Authorization": f"Bearer {key}"})).status_code == 200
    await client.post("/api/v1/integrations/meeting-feed/key", headers=ah)
    assert (await client.get(url, params=q, headers={"X-API-Key": key})).status_code == 401

    r = await client.get(url, params={"date_from": "2026-01-01", "date_to": "2027-12-31"}, headers={"X-API-Key": "x"})
    assert r.status_code == 401
