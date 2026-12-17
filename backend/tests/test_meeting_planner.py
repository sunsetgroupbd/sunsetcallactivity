"""Meeting page: pick a customer, save a meeting with start/end time, edit it any time."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.lead import Lead
from app.models.meeting_activity import MeetingActivityEntry
from tests.conftest import emp_headers

TODAY = date.today()


@pytest.fixture
def no_commit(monkeypatch, db):
    # endpoints commit; keep the test inside its rollback
    monkeypatch.setattr(db, "commit", db.flush)


async def _lead(db, owner, name, source="fb_lead", status="hp", onboarded=False):
    lead = Lead(
        name=name, phone="0171" + name[-1] * 7, source=source, status=status,
        assigned_to_id=owner.id, lead_date=TODAY, is_onboarded=onboarded,
    )
    db.add(lead)
    await db.flush()
    return lead


async def _slots(db, report_id, activity):
    row = (
        await db.execute(
            select(MeetingActivityEntry).where(
                MeetingActivityEntry.report_id == report_id, MeetingActivityEntry.activity_type == activity
            )
        )
    ).scalar_one_or_none()
    return None if row is None else (row.slot_10am_1pm, row.slot_2pm_5pm, row.slot_5pm_6pm)


@pytest.mark.asyncio
async def test_customer_list_open_stages_and_counts(client: AsyncClient, no_commit, db, employee_user, employee_user_2):
    await _lead(db, employee_user, "Rahim A", "fb_lead", "hp")
    await _lead(db, employee_user, "Karim B", "fb_lead", "fup")
    await _lead(db, employee_user, "Salam C", "fair_lead", "ni")  # closed stage: not listed
    await _lead(db, employee_user, "Jabbar D", "reference", "p", onboarded=True)
    await _lead(db, employee_user_2, "Other E", "fb_lead", "hp")  # someone else's
    h = await emp_headers(client, employee_user)

    r = await client.get("/api/v1/meetings/customers", headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert [c["name"] for c in body["items"]] == ["Rahim A", "Karim B"]  # HP before FUP
    assert body["counts"] == {"fb_lead": {"hp": 1, "p": 0, "fup": 1, "total": 2}}

    r = await client.get("/api/v1/meetings/customers?status=fup&search=kar", headers=h)
    assert [c["name"] for c in r.json()["items"]] == ["Karim B"]
    assert r.json()["counts"]["fb_lead"]["total"] == 2  # counts ignore filters

    r = await client.get("/api/v1/meetings/customers?onboarded=true", headers=h)
    assert [c["name"] for c in r.json()["items"]] == ["Jabbar D"]


@pytest.mark.asyncio
async def test_indoor_meeting_saved_edited_and_moved(client: AsyncClient, no_commit, db, employee_user, employee_user_2):
    lead = await _lead(db, employee_user, "Rahim A", status="fup")
    other = await _lead(db, employee_user_2, "Other E")
    h = await emp_headers(client, employee_user)

    # someone else's customer is refused; end before start is refused
    r = await client.post("/api/v1/outdoor-logs", json={"visit_type": "indoor", "lead_id": other.id}, headers=h)
    assert r.status_code == 403
    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "indoor", "lead_id": lead.id, "departure_time": "11:00 AM", "return_time": "10:30 AM"},
        headers=h,
    )
    assert r.status_code == 422

    r = await client.post(
        "/api/v1/outdoor-logs",
        json={
            "visit_date": TODAY.isoformat(), "visit_type": "indoor", "lead_id": lead.id,
            "departure_time": "11:00 AM", "return_time": "11:45 AM",
            "client_count": 2, "guest_count": 1, "purpose": "emi",
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    log = r.json()
    assert log["title"] == "Rahim A" and log["lead_name"] == "Rahim A" and log["duration_minutes"] == 45
    assert (log["client_count"], log["guest_count"]) == (2, 1)
    assert log["purpose"] is None  # purpose is only for onboarded customers
    report_id = log["report_id"]
    assert await _slots(db, report_id, "indoor_cx_count") == (1, None, None)
    assert await _slots(db, report_id, "indoor_cx_time_minutes") == (45, None, None)

    # later: time moved to the afternoon and shortened, extras added, stage moved to HP
    r = await client.put(
        f"/api/v1/outdoor-logs/{log['id']}",
        json={"departure_time": "03:00 PM", "return_time": "03:20 PM", "extra_guest_count": 2, "lead_status": "hp"},
        headers=h,
    )
    assert r.status_code == 200, r.text
    assert r.json()["extra_guest_count"] == 2 and r.json()["client_count"] == 2
    assert r.json()["lead_status"] == "hp"
    assert await _slots(db, report_id, "indoor_cx_time_minutes") == (None, 20, None)  # recalculated, not kept at max

    # switched to outdoor: headcount is dropped, outdoor slots take it
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"visit_type": "client_site"}, headers=h)
    assert r.json()["client_count"] is None and r.json()["lead_id"] == lead.id
    assert await _slots(db, report_id, "indoor_cx_count") == (None, None, None)
    assert await _slots(db, report_id, "outdoor_visit_count") == (None, 1, None)

    # moved to tomorrow: today's report empties, tomorrow's gets it
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"visit_date": tomorrow}, headers=h)
    assert r.status_code == 200 and r.json()["visit_date"] == tomorrow
    assert await _slots(db, report_id, "outdoor_visit_count") == (None, None, None)
    assert await _slots(db, r.json()["report_id"], "outdoor_visit_count") == (None, 1, None)

    # someone else cannot edit it
    h2 = await emp_headers(client, employee_user_2, "EmpPass456")
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"title": "x"}, headers=h2)
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_onboarded_purpose_and_other_duty(client: AsyncClient, no_commit, db, employee_user):
    lead = await _lead(db, employee_user, "Jabbar D", onboarded=True)
    h = await emp_headers(client, employee_user)

    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "indoor", "lead_id": lead.id, "purpose": "new_share",
              "departure_time": "12:00 PM", "return_time": "12:30 PM"},
        headers=h,
    )
    assert r.status_code == 200 and r.json()["purpose"] == "new_share"
    r = await client.post("/api/v1/outdoor-logs", json={"visit_type": "indoor", "purpose": "cash"}, headers=h)
    assert r.status_code == 422

    # team meeting: no customer allowed, times give the minutes
    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "team", "lead_id": lead.id, "departure_time": "05:00 PM", "return_time": "05:30 PM"},
        headers=h,
    )
    assert r.status_code == 422
    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "team", "departure_time": "05:00 PM", "return_time": "05:30 PM"},
        headers=h,
    )
    assert r.status_code == 200 and r.json()["title"] == "Team Meeting"
    assert await _slots(db, r.json()["report_id"], "team_meeting_time_minutes") == (None, None, 30)


@pytest.mark.asyncio
async def test_cancel_and_restore_meeting(client: AsyncClient, no_commit, db, employee_user):
    lead = await _lead(db, employee_user, "Rahim A")
    h = await emp_headers(client, employee_user)
    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "client_site", "lead_id": lead.id, "departure_time": "11:00 AM", "return_time": "12:00 PM"},
        headers=h,
    )
    log = r.json()
    assert await _slots(db, log["report_id"], "outdoor_visit_count") == (1, None, None)

    # cancelled: stays listed with its reason, leaves the report and the "last met" date
    r = await client.put(
        f"/api/v1/outdoor-logs/{log['id']}", json={"status": "cancelled", "cancel_reason": "Client did not come"}, headers=h
    )
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["cancel_reason"]) == ("cancelled", "Client did not come")
    assert await _slots(db, log["report_id"], "outdoor_visit_count") == (None, None, None)
    r = await client.get(f"/api/v1/outdoor-logs?visit_date={log['visit_date']}", headers=h)
    assert [l["status"] for l in r.json()] == ["cancelled"]
    r = await client.get("/api/v1/meetings/customers", headers=h)
    assert r.json()["items"][0]["last_meeting_date"] is None

    # editing the time keeps it cancelled
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"return_time": "12:30 PM"}, headers=h)
    assert r.json()["status"] == "cancelled"

    # restored: back in the report
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"status": "completed"}, headers=h)
    assert (r.json()["status"], r.json()["cancel_reason"]) == ("completed", None)
    assert await _slots(db, log["report_id"], "outdoor_time_minutes") == (90, None, None)


@pytest.mark.asyncio
async def test_meeting_report_admin(client: AsyncClient, no_commit, db, admin_user, employee_user):
    from tests.conftest import admin_headers

    new = await _lead(db, employee_user, "Rahim A")
    old = await _lead(db, employee_user, "Jabbar D", onboarded=True)
    h = await emp_headers(client, employee_user)
    day = TODAY.isoformat()
    base = {"visit_date": day, "departure_time": "11:00 AM", "return_time": "11:30 AM"}
    await client.post("/api/v1/outdoor-logs", json={**base, "visit_type": "indoor", "lead_id": new.id,
                                                   "client_count": 2, "guest_count": 1, "extra_guest_count": 2}, headers=h)
    await client.post("/api/v1/outdoor-logs", json={**base, "visit_type": "indoor", "lead_id": old.id,
                                                   "purpose": "emi", "client_count": 1}, headers=h)
    r = await client.post("/api/v1/outdoor-logs", json={**base, "visit_type": "client_site", "lead_id": new.id}, headers=h)
    await client.put(f"/api/v1/outdoor-logs/{r.json()['id']}", json={"status": "cancelled", "cancel_reason": "Rescheduled"}, headers=h)
    await client.post("/api/v1/outdoor-logs", json={**base, "visit_type": "team"}, headers=h)

    # executives cannot open it
    r = await client.get(f"/api/v1/meetings/report?date_from={day}&date_to={day}", headers=h)
    assert r.status_code == 403

    ah = await admin_headers(client, admin_user)
    r = await client.get(f"/api/v1/meetings/report?date_from={day}&date_to={day}", headers=ah)
    assert r.status_code == 200, r.text
    t = r.json()["totals"]
    assert (t["meetings"], t["indoor"], t["outdoor"], t["team"], t["cancelled"]) == (3, 2, 0, 1, 1)
    assert (t["clients"], t["guests"], t["extra_guests"], t["emi"]) == (3, 3, 2, 1)
    assert (t["customers"], t["new_customer_meetings"], t["onboarded_meetings"], t["minutes"]) == (2, 1, 1, 90)
    # per type
    assert (t["indoor_minutes"], t["outdoor_minutes"], t["team_minutes"]) == (60, 0, 30)
    assert (t["indoor_new"], t["indoor_onboarded"], t["outdoor_new"]) == (1, 1, 0)
    assert (t["indoor_cancelled"], t["outdoor_cancelled"]) == (0, 1)
    # one executive only
    r2 = await client.get(f"/api/v1/meetings/report?date_from={day}&date_to={day}&employee_id={employee_user.id}", headers=ah)
    assert r2.json()["totals"]["meetings"] == 3 and len(r2.json()["rows"]) == 1
    r2 = await client.get(f"/api/v1/meetings/report?date_from={day}&date_to={day}&employee_id={admin_user.id}", headers=ah)
    assert r2.json()["totals"]["meetings"] == 0 and r2.json()["rows"] == []
    row = r.json()["rows"][0]
    assert row["employee_name"] == employee_user.full_name and row["meetings"] == 3
    detail = {m["visit_type"]: m for m in r.json()["meetings"]}
    assert detail["client_site"]["cancel_reason"] == "Rescheduled"

    r = await client.get("/api/v1/meetings/report?date_from=2026-01-01&date_to=2026-06-01", headers=ah)
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_outdoor_purpose_rules(client: AsyncClient, no_commit, db, employee_user):
    new = await _lead(db, employee_user, "Rahim A")
    old = await _lead(db, employee_user, "Jabbar D", onboarded=True)
    h = await emp_headers(client, employee_user)
    base = {"visit_type": "client_site", "departure_time": "03:00 PM", "return_time": "04:00 PM"}

    # not onboarded: always Visit, whatever is sent
    r = await client.post("/api/v1/outdoor-logs", json={**base, "lead_id": new.id, "purpose": "payment_collection"}, headers=h)
    assert r.json()["purpose"] == "visit"

    # onboarded: Visit by default, or Payment Collection
    r = await client.post("/api/v1/outdoor-logs", json={**base, "lead_id": old.id}, headers=h)
    assert r.json()["purpose"] == "visit"
    r = await client.post("/api/v1/outdoor-logs", json={**base, "lead_id": old.id, "purpose": "payment_collection"}, headers=h)
    log = r.json()
    assert log["purpose"] == "payment_collection"

    # switched to indoor: an outdoor purpose does not carry over; indoor ones apply
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"visit_type": "indoor"}, headers=h)
    assert r.json()["purpose"] is None
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"purpose": "tb"}, headers=h)
    assert r.json()["purpose"] == "tb"
    # an indoor purpose on an outdoor meeting falls back to Visit
    r = await client.put(f"/api/v1/outdoor-logs/{log['id']}", json={"visit_type": "client_site"}, headers=h)
    assert r.json()["purpose"] == "visit"


@pytest.mark.asyncio
async def test_fair_duty_has_its_own_report_row(client: AsyncClient, no_commit, db, employee_user):
    lead = await _lead(db, employee_user, "Rahim A")
    h = await emp_headers(client, employee_user)
    day = TODAY.isoformat()
    r = await client.post("/api/v1/outdoor-logs", json={"visit_date": day, "visit_type": "client_site", "lead_id": lead.id,
                                                       "departure_time": "11:00 AM", "return_time": "12:00 PM"}, headers=h)
    rid = r.json()["report_id"]
    await client.post("/api/v1/outdoor-logs", json={"visit_date": day, "visit_type": "fair",
                                                   "departure_time": "3:00 PM", "return_time": "5:00 PM"}, headers=h)
    # fair is not an outdoor customer visit
    assert await _slots(db, rid, "outdoor_visit_count") == (1, None, None)
    assert await _slots(db, rid, "outdoor_time_minutes") == (60, None, None)
    assert await _slots(db, rid, "fair_time_minutes") == (None, 120, None)


def test_performance_visits_ignore_time_rows():
    from types import SimpleNamespace as NS

    from app.services.performance_collection_service import PerformanceCollectionService

    def me(act, s1=None, total=None):
        return NS(activity_type=act, total_count=total, slot_10am_1pm=s1, slot_2pm_5pm=None, slot_5pm_6pm=None)

    rep = NS(sales_collection_entries=[], call_entries=[], meeting_entries=[
        me("outdoor_visit_count", 2, 2), me("outdoor_time_minutes", 90),
        me("indoor_cx_count", 1, 1), me("indoor_cx_time_minutes", 45), me("fair_time_minutes", 120),
    ])
    out = PerformanceCollectionService._aggregate_reports_metrics([rep])
    assert (out["outdoor_visits"], out["indoor_cx"]) == (2, 1)
