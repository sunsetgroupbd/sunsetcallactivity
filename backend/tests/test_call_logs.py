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
    assert body["summary"] == {"calls": 3, "total_seconds": 175, "avg_seconds": 58, "connected": 2, "nr": 1}
    assert [i["call_duration_seconds"] for i in body["items"]] == [None, 130, 45]  # newest first
    assert body["items"][1]["lead_name"] == "CL Lead" and body["items"][1]["to_status"] == "hp"

    r = await client.get(f"/api/v1/call-logs?date_from=2026-12-12&employee_id={employee_user.id}", headers=ah)
    assert r.json()["summary"]["calls"] == 2

    r = await client.get("/api/v1/call-logs?date_from=2026-12-11&date_to=2026-12-12", headers=ah)
    assert r.json()["summary"]["calls"] == 4


@pytest.mark.asyncio
async def test_report_summary_call_time_includes_dialer_time(client, db, admin_user, employee_user, no_commit):
    from app.models.report import DailyActivityReport, ReportStatus
    from tests.conftest import admin_headers

    lead = Lead(name="CT Lead", phone="01700000098", source="fb_lead", status="p",
                assigned_to_id=employee_user.id, lead_date=date(2026, 12, 12))
    report = DailyActivityReport(employee_id=employee_user.id, report_date=date(2026, 12, 12),
                                 status=ReportStatus.SUBMITTED)
    db.add_all([lead, report])
    await db.flush()
    db.add_all([
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, to_status="p",
                    called_at=datetime(2026, 12, 12, 4, 0, tzinfo=timezone.utc), call_duration_seconds=100),
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, to_status="hp",
                    called_at=datetime(2026, 12, 12, 5, 0, tzinfo=timezone.utc), call_duration_seconds=50),
        # next Dhaka day — not counted
        LeadCallLog(lead_id=lead.id, caller_id=employee_user.id, to_status="nr",
                    called_at=datetime(2026, 12, 12, 19, 0, tzinfo=timezone.utc), call_duration_seconds=600),
    ])
    await db.flush()

    r = await client.get(f"/api/v1/reports/{report.id}/summary", headers=await admin_headers(client, admin_user))
    assert r.status_code == 200, r.text
    assert r.json()["call_log_seconds"] == 150
    assert r.json()["total_call_duration_minutes"] == 3  # 150s rounds to 3 min


@pytest.mark.asyncio
async def test_call_logs_filters_and_per_employee(client, db, admin_user, employee_user, employee_user_2, no_commit):
    """Per-employee dials / connected / stages, the filters, and handover lines not counted as dials."""
    from tests.conftest import admin_headers

    lead = Lead(name="F Lead", phone="01700000098", source="fb_lead", status="p",
                assigned_to_id=employee_user.id, lead_date=date(2026, 12, 20))
    db.add(lead)
    await db.flush()
    # 20 Dec 2026, Dhaka = UTC+6
    at = lambda h, m=0: datetime(2026, 12, 20, h - 6, m, tzinfo=timezone.utc)  # noqa: E731
    e1, e2 = employee_user.id, employee_user_2.id
    db.add_all([
        LeadCallLog(lead_id=lead.id, caller_id=e1, to_status="hp", called_at=at(10, 30), call_duration_seconds=120),
        LeadCallLog(lead_id=lead.id, caller_id=e1, to_status="p", called_at=at(11), call_duration_seconds=40),
        LeadCallLog(lead_id=lead.id, caller_id=e1, to_status="nr", called_at=at(12), call_duration_seconds=None),
        LeadCallLog(lead_id=lead.id, caller_id=e1, to_status="fup", called_at=at(20), call_duration_seconds=10),
        LeadCallLog(lead_id=lead.id, caller_id=e2, to_status="ni", called_at=at(9, 30), call_duration_seconds=25),
        LeadCallLog(lead_id=lead.id, caller_id=e2, to_status="nr", called_at=at(15), call_duration_seconds=0),
        # handover audit line: not a dial
        LeadCallLog(lead_id=lead.id, caller_id=e1, to_status="p", called_at=at(16),
                    notes="[Lead Handover] moved to another executive"),
    ])
    await db.flush()
    ah = await admin_headers(client, admin_user)
    base = "/api/v1/call-logs?date_from=2026-12-20"

    body = (await client.get(base, headers=ah)).json()
    assert body["summary"]["calls"] == 6 and body["summary"]["connected"] == 4 and body["summary"]["nr"] == 2
    per = {e["employee_id"]: e for e in body["by_employee"]}
    assert (per[e1]["dials"], per[e1]["connected"], per[e1]["nr"]) == (4, 3, 1)
    assert (per[e1]["hp"], per[e1]["p"], per[e1]["fup"], per[e1]["ni"], per[e1]["talk_seconds"]) == (1, 1, 1, 0, 170)
    assert (per[e2]["dials"], per[e2]["ni"], per[e2]["nr"]) == (2, 1, 1)
    assert body["by_employee"][0]["employee_id"] == e1  # most dials first
    assert len(body["items"]) == 6

    def calls(q):
        return client.get(f"{base}&{q}", headers=ah)

    assert (await calls("status=hp")).json()["summary"]["calls"] == 1
    assert (await calls("connected=no")).json()["summary"]["calls"] == 2
    assert (await calls("connected=yes")).json()["summary"]["calls"] == 4
    office = (await calls("hours=office")).json()  # drops 9:30 AM and 8 PM
    assert office["summary"]["calls"] == 4 and len(office["items"]) == 4
    assert (await calls("min_sec=60")).json()["summary"]["calls"] == 1
    assert (await calls("max_sec=30")).json()["summary"]["calls"] == 4  # 0, none, 10, 25
    assert (await calls("status=bad")).status_code == 422
    r = await client.get("/api/v1/call-logs?date_from=2026-01-01&date_to=2026-12-20", headers=ah)
    assert r.status_code == 422
