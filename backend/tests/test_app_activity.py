"""Sunset Android app upload + App Call Report."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient

from app.core.config import settings
from app.services.app_activity_service import office_seconds
from tests.conftest import admin_headers, emp_headers

DHAKA = ZoneInfo("Asia/Dhaka")
KEY = {"X-App-Key": "test-app-key"}


@pytest.fixture
def app_key(monkeypatch, db):
    monkeypatch.setattr(settings, "MOBILE_APP_KEY", "test-app-key")
    monkeypatch.setattr(settings, "APP_OFFICE_START", "10:00")
    monkeypatch.setattr(settings, "APP_OFFICE_END", "19:00")
    monkeypatch.setattr(settings, "APP_OFFICE_OFF_DAYS", "4")
    # endpoints commit; keep the test inside its rollback
    monkeypatch.setattr(db, "commit", db.flush)


def _device(**extra):
    return {"device_id": "device-0001", "sim_number": "+8801711000001", **extra}


@pytest.mark.asyncio
async def test_key_required(client: AsyncClient, app_key):
    r = await client.post("/api/v1/app-activity/ping", json=_device())
    assert r.status_code == 401
    r = await client.post("/api/v1/app-activity/ping", json=_device(), headers={"X-App-Key": "wrong"})
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_calls_sync_match_dedupe_and_report(client: AsyncClient, app_key, db, admin_user, employee_user):
    employee_user.phone = "01711-000001"
    await db.flush()

    ping = await client.post(
        "/api/v1/app-activity/ping",
        json=_device(permissions={"call_log": True, "usage_access": False}),
        headers=KEY,
    )
    assert ping.status_code == 200, ping.text
    assert ping.json()["matched"] is True and ping.json()["employee_name"] == employee_user.full_name

    now = datetime.now(DHAKA).replace(microsecond=0)
    calls = [
        {"client_id": "c1", "number": "01811111111", "type": "outgoing", "started_at": now.isoformat(), "duration_sec": 95},
        {"client_id": "c2", "number": "01811111112", "type": "outgoing", "started_at": now.isoformat(), "duration_sec": 0},
        {"client_id": "c3", "number": "01811111113", "type": "incoming", "started_at": now.isoformat(), "duration_sec": 30},
        {"client_id": "c4", "number": "01811111114", "type": "missed", "started_at": now.isoformat(), "duration_sec": 12},
        {"client_id": "c5", "number": "x", "type": "video", "started_at": now.isoformat(), "duration_sec": 1},
        {"client_id": "c1", "number": "01811111111", "type": "outgoing", "started_at": now.isoformat(), "duration_sec": 95},
    ]
    r = await client.post("/api/v1/app-activity/calls/sync", json=_device(calls=calls), headers=KEY)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["accepted"], body["duplicate"], body["rejected"]) == (4, 1, 1)
    assert body["results"][4]["status"] == "rejected"

    # Retry of the same batch: everything already stored is a duplicate
    r = await client.post("/api/v1/app-activity/calls/sync", json=_device(calls=calls[:4]), headers=KEY)
    assert r.json()["duplicate"] == 4 and r.json()["accepted"] == 0

    # A number that matches nobody stays out of employee rows
    await client.post(
        "/api/v1/app-activity/calls/sync",
        json={"device_id": "device-0002", "sim_number": "01999000000",
              "calls": [{"client_id": "z1", "number": "1", "type": "outgoing", "started_at": now.isoformat(), "duration_sec": 5}]},
        headers=KEY,
    )

    h = await admin_headers(client, admin_user)
    rep = await client.get("/api/v1/app-activity/report", headers=h)
    assert rep.status_code == 200, rep.text
    data = rep.json()
    assert len(data["rows"]) == 1
    row = data["rows"][0]
    assert row["employee_id"] == employee_user.id
    assert row["calls"] == {"outgoing": 2, "connected": 1, "incoming": 1, "missed": 1, "rejected": 0, "talk_sec": 125}
    assert row["devices"][0]["perm_usage_access"] is False
    assert [u["sim_number"] for u in data["unmatched"]] == ["1999000000"]

    lst = await client.get("/api/v1/app-activity/calls", params={"sim_number": "01711000001"}, headers=h)
    assert len(lst.json()["items"]) == 4

    # Employees cannot read the report
    eh = await emp_headers(client, employee_user)
    assert (await client.get("/api/v1/app-activity/report", headers=eh)).status_code == 403


@pytest.mark.asyncio
async def test_usage_sync_replaces_and_splits_office_time(client: AsyncClient, app_key, db, admin_user, employee_user):
    employee_user.phone = "01711000001"
    await db.flush()
    # a recent non-Friday
    d = datetime.now(DHAKA).date() - timedelta(days=1)
    while d.weekday() == 4:
        d -= timedelta(days=1)

    def at(h, m=0):
        return datetime(d.year, d.month, d.day, h, m, tzinfo=DHAKA).isoformat()

    yt = {
        "package": "com.google.android.youtube", "name": "YouTube", "foreground_sec": 3600,
        # 09:30–10:30 overlaps 10:00–10:30 (merged); office part = 10:00–10:30 + 18:30–19:00
        "intervals": [[at(9, 30), at(10, 30)], [at(10, 0), at(10, 30)], [at(18, 30), at(19, 0)]],
    }
    fb = {"package": "com.facebook.katana", "name": "Facebook", "foreground_sec": 600}
    wa = {"package": "com.whatsapp", "name": "WhatsApp", "foreground_sec": 5000}  # work app: ignored
    body = _device(days=[{"date": d.isoformat(), "apps": [yt, fb, wa]}])
    r = await client.post("/api/v1/app-activity/usage/sync", json=body, headers=KEY)
    assert r.status_code == 200, r.text
    assert r.json()["apps_saved"] == 2

    # Same day sent again later with a bigger total: replaces, not adds
    yt2 = {**yt, "foreground_sec": 4000}
    await client.post("/api/v1/app-activity/usage/sync", json=_device(days=[{"date": d.isoformat(), "apps": [yt2]}]), headers=KEY)

    h = await admin_headers(client, admin_user)
    rep = (await client.get("/api/v1/app-activity/report", params={"date_from": d.isoformat()}, headers=h)).json()
    u = rep["rows"][0]["usage"]
    assert u["total_sec"] == 4600
    assert u["by_group"]["YouTube"] == 4000 and u["by_group"]["Facebook"] == 600
    assert "WhatsApp" not in u["by_group"] and u["by_group"]["Other"] == 0
    # Facebook came without intervals → split unavailable for this employee
    assert u["office_sec"] is None and u["outside_sec"] is None

    items = (await client.get("/api/v1/app-activity/usage", params={"sim_number": "01711000001", "date_from": d.isoformat()}, headers=h)).json()["items"]
    yt_item = next(i for i in items if i["group"] == "YouTube")
    assert yt_item["office_sec"] == 3600  # 10:00–10:30 + 18:30–19:00
    assert yt_item["outside_sec"] == 400
    assert next(i for i in items if i["group"] == "Facebook")["office_sec"] is None


def test_office_seconds_friday_and_overlap(monkeypatch):
    monkeypatch.setattr(settings, "APP_OFFICE_OFF_DAYS", "4")
    friday = date(2026, 12, 18)
    assert friday.weekday() == 4
    iv = [[datetime(2026, 12, 18, 11, tzinfo=DHAKA).isoformat(), datetime(2026, 12, 18, 12, tzinfo=DHAKA).isoformat()]]
    assert office_seconds(friday, iv) == 0
    sat = date(2026, 12, 19)
    iv = [
        [datetime(2026, 12, 19, 11, tzinfo=DHAKA).isoformat(), datetime(2026, 12, 19, 12, tzinfo=DHAKA).isoformat()],
        [datetime(2026, 12, 19, 11, 30, tzinfo=DHAKA).isoformat(), datetime(2026, 12, 19, 12, 30, tzinfo=DHAKA).isoformat()],
    ]
    assert office_seconds(sat, iv) == 5400


@pytest.mark.asyncio
async def test_delete_app_data_admin_only(client: AsyncClient, app_key, db, admin_user, employee_user):
    from app.core.security import hash_password
    from app.models.user import User, UserRole
    from tests.conftest import get_token

    employee_user.phone = "01711000001"
    sub = User(full_name="Sub", email="subdel@sunsetgroup.com", username="subdel",
               password_hash=hash_password("SubPass123"), role=UserRole.SUB_ADMIN, is_active=True)
    db.add(sub)
    await db.flush()
    now = datetime.now(DHAKA).replace(microsecond=0).isoformat()
    await client.post(
        "/api/v1/app-activity/calls/sync",
        json=_device(calls=[{"client_id": "d1", "number": "1", "type": "outgoing", "started_at": now, "duration_sec": 9}]),
        headers=KEY,
    )
    params = {"sim_number": "01711000001"}
    sh = {"Authorization": f"Bearer {await get_token(client, 'subdel', 'SubPass123')}"}
    assert (await client.delete("/api/v1/app-activity/data", params=params, headers=sh)).status_code == 403

    h = await admin_headers(client, admin_user)
    r = await client.delete("/api/v1/app-activity/data", params=params, headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"calls": 1, "usage_rows": 0, "devices": 1}
    rep = (await client.get("/api/v1/app-activity/report", headers=h)).json()
    assert rep["rows"] == []


@pytest.mark.asyncio
async def test_remove_device_keeps_calls_and_comes_back_on_sync(client: AsyncClient, app_key, db, admin_user, employee_user):
    employee_user.phone = "01711000001"
    await db.flush()
    now = datetime.now(DHAKA)
    old = (now - timedelta(days=40)).replace(microsecond=0).isoformat()
    await client.post(
        "/api/v1/app-activity/calls/sync",
        json=_device(calls=[{"client_id": "r1", "number": "1", "type": "outgoing", "started_at": old, "duration_sec": 9}]),
        headers=KEY,
    )
    h = await admin_headers(client, admin_user)
    today = now.date().isoformat()
    window = {"date_from": today, "date_to": today}
    rep = (await client.get("/api/v1/app-activity/report", params=window, headers=h)).json()
    assert [r["sim_number"] for r in rep["rows"]] == ["1711000001"]  # listed with 0 calls today

    r = await client.delete("/api/v1/app-activity/device", params={"sim_number": "01711000001"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"devices": 1}
    rep = (await client.get("/api/v1/app-activity/report", params=window, headers=h)).json()
    assert rep["rows"] == []
    assert any("(ID" in s for s in rep["no_app"])
    # old calls are kept
    past = (now - timedelta(days=40)).date().isoformat()
    rep = (await client.get("/api/v1/app-activity/report", params={"date_from": past, "date_to": past}, headers=h)).json()
    assert rep["rows"][0]["calls"]["outgoing"] == 1

    # installed again: the next sync brings the phone back
    await client.post("/api/v1/app-activity/ping", json=_device(device_id="device-0002"), headers=KEY)
    rep = (await client.get("/api/v1/app-activity/report", params=window, headers=h)).json()
    assert [r["sim_number"] for r in rep["rows"]] == ["1711000001"]


@pytest.mark.asyncio
async def test_office_hours_call_filter(client: AsyncClient, app_key, db, admin_user, employee_user):
    """hours=office counts only calls that start 10:00-19:00 Dhaka time, also on an off day (Friday here)."""
    employee_user.phone = "01711-000001"
    await db.flush()
    today = datetime.now(DHAKA).date()
    day = today - timedelta(days=(today.weekday() - 4) % 7 or 7)  # the last Friday before today
    at = lambda h, m: datetime(day.year, day.month, day.day, h, m, tzinfo=DHAKA).isoformat()  # noqa: E731
    calls = [
        {"client_id": "o1", "number": "01811111111", "type": "outgoing", "started_at": at(9, 59), "duration_sec": 10},
        {"client_id": "o2", "number": "01811111112", "type": "outgoing", "started_at": at(10, 0), "duration_sec": 20},
        {"client_id": "o3", "number": "01811111113", "type": "incoming", "started_at": at(18, 59), "duration_sec": 30},
        {"client_id": "o4", "number": "01811111114", "type": "outgoing", "started_at": at(19, 0), "duration_sec": 40},
        {"client_id": "o5", "number": "01811111115", "type": "missed", "started_at": at(21, 30), "duration_sec": 0},
    ]
    r = await client.post("/api/v1/app-activity/calls/sync", json=_device(calls=calls), headers=KEY)
    assert r.status_code == 200, r.text

    h = await admin_headers(client, admin_user)
    params = {"date_from": day.isoformat(), "date_to": day.isoformat()}

    def row(body):
        return next(x for x in body["rows"] if x["employee_id"] == employee_user.id)["calls"]

    full = await client.get("/api/v1/app-activity/report", params=params, headers=h)
    assert full.status_code == 200 and full.json()["office_only"] is False
    c = row(full.json())
    assert (c["outgoing"], c["incoming"], c["missed"], c["talk_sec"]) == (3, 1, 1, 100)

    office = await client.get("/api/v1/app-activity/report", params={**params, "hours": "office"}, headers=h)
    assert office.status_code == 200 and office.json()["office_only"] is True
    c = row(office.json())
    assert (c["outgoing"], c["incoming"], c["missed"], c["talk_sec"]) == (1, 1, 0, 50)

    lst = await client.get(
        "/api/v1/app-activity/calls",
        params={**params, "sim_number": "01711000001", "hours": "office"},
        headers=h,
    )
    assert lst.status_code == 200
    assert sorted(i["duration_sec"] for i in lst.json()["items"]) == [20, 30]

    bad = await client.get("/api/v1/app-activity/report", params={**params, "hours": "night"}, headers=h)
    assert bad.status_code == 422
