"""Admin Call Logs page API."""
from __future__ import annotations

from datetime import date, datetime, timezone

import pytest

from app.models.lead import Lead, LeadCallLog


@pytest.fixture
def no_commit(db, monkeypatch):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_call_logs_by_dhaka_day_and_employee(client, db, admin_user, employee_user, employee_user_2, no_commit):
    from tests.conftest import admin_headers, emp_headers

    lead = Lead(name="CL Lead", phone="01700000099", source="fb_lead", status="p",
                assigned_to_id=employee_user.id, lead_date=date(2026, 12, 12))
    db.add(lead)
    await db.flush()
    # 12 Dec 2026 in Dhaka = 11 Dec 18:00 UTC .. 12 Dec 18:00 UTC
    db.add_all([
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, from_status="nr", to_status="p",
                    called_at=datetime(2026, 12, 11, 19, 0, tzinfo=timezone.utc), call_duration_seconds=45),
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, from_status="p", to_status="hp",
                    called_at=datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc), call_duration_seconds=130),
        LeadCallLog(lead_id=lead.id, caller_id=employee_user_2.id, from_status="hp", to_status="nr",
                    called_at=datetime(2026, 12, 12, 11, 0, tzinfo=timezone.utc), call_duration_seconds=None),
        # 11 Dec in Dhaka — outside the day
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, from_status=None, to_status="nr",
                    called_at=datetime(2026, 12, 11, 17, 0, tzinfo=timezone.utc), call_duration_seconds=20),
    ])
    await db.flush()

    r = await client.get("/api/v1/call-logs?date_from=2026-12-12", headers=await emp_headers(client, employee_user))
    assert r.status_code == 403

    ah = await admin_headers(client, admin_user)
    r = await client.get("/api/v1/call-logs?date_from=2026-12-12", headers=ah)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["summary"] == {"calls": 3, "total_seconds": 175, "avg_seconds": 58}
    assert [i["call_duration_seconds"] for i in body["items"]] == [None, 130, 45]  # newest first
    assert body["items"][1]["lead_name"] == "CL Lead" and body["items"][1]["to_status"] == "hp"

    r = await client.get(f"/api/v1/call-logs?date_from=2026-12-12&employee_id={employee_user.id}", headers=ah)
    assert r.json()["summary"]["calls"] == 2

    r = await client.get("/api/v1/call-logs?date_from=2026-12-11&date_to=2026-12-12", headers=ah)
    assert r.json()["summary"]["calls"] == 4
