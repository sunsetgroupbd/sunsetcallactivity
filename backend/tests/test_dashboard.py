"""Tests for dashboard aggregation and date filtering."""
from __future__ import annotations

import pytest
from httpx import AsyncClient

from tests.conftest import emp_headers, admin_headers


async def _make_report(client, headers, date_str) -> int:
    r = await client.post("/api/v1/reports", json={"report_date": date_str}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


@pytest.mark.asyncio
async def test_dashboard_summary_aggregates_multiple_reports(
    client: AsyncClient, employee_user
):
    headers = await emp_headers(client, employee_user)

    # Create 2 reports with call data
    for date_str, dialed in [("2026-05-01", 30), ("2026-05-02", 20)]:
        rid = await _make_report(client, headers, date_str)
        await client.put(
            f"/api/v1/reports/{rid}/calls",
            json={"entries": [{"lead_category": "HP", "total_dialed": dialed, "total_connected": dialed // 2}]},
            headers=headers,
        )

    resp = await client.get(
        "/api/v1/dashboard/summary",
        params={"date_from": "2026-05-01", "date_to": "2026-05-02"},
        headers=headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_dialed"] == 50
    assert body["total_connected"] == 25


@pytest.mark.asyncio
async def test_dashboard_date_filter_excludes_out_of_range(
    client: AsyncClient, employee_user
):
    headers = await emp_headers(client, employee_user)

    rid = await _make_report(client, headers, "2026-06-10")
    await client.put(
        f"/api/v1/reports/{rid}/calls",
        json={"entries": [{"lead_category": "X", "total_dialed": 50}]},
        headers=headers,
    )

    # Query only June 1–5 — report is June 10, should not appear
    resp = await client.get(
        "/api/v1/dashboard/summary",
        params={"date_from": "2026-06-01", "date_to": "2026-06-05"},
        headers=headers,
    )
    assert resp.json()["total_dialed"] == 0
    assert resp.json()["report_count"] == 0


@pytest.mark.asyncio
async def test_connection_rate_calculated(client: AsyncClient, employee_user):
    headers = await emp_headers(client, employee_user)
    rid = await _make_report(client, headers, "2026-07-01")
    await client.put(
        f"/api/v1/reports/{rid}/calls",
        json={"entries": [{"lead_category": "Y", "total_dialed": 100, "total_connected": 40}]},
        headers=headers,
    )
    resp = await client.get(
        "/api/v1/dashboard/summary",
        params={"date_from": "2026-07-01", "date_to": "2026-07-01"},
        headers=headers,
    )
    from decimal import Decimal
    rate = Decimal(resp.json()["connection_rate_pct"])
    assert rate == Decimal("40.00")


@pytest.mark.asyncio
async def test_connection_rate_none_when_no_dialed(client: AsyncClient, employee_user):
    headers = await emp_headers(client, employee_user)
    resp = await client.get(
        "/api/v1/dashboard/summary",
        params={"date_from": "2026-08-01", "date_to": "2026-08-01"},
        headers=headers,
    )
    body = resp.json()
    # Either no report or total_dialed=0 → connection_rate_pct is None or absent
    rate = body.get("connection_rate_pct")
    assert rate is None or rate == "0"


@pytest.mark.asyncio
async def test_meeting_minutes_are_not_counted_as_meetings(db, employee_user):
    """One 30-minute indoor meeting: credit for 1 meeting, not 30 (indoor_cx_time_minutes holds minutes)."""
    from datetime import date

    from app.models.meeting_activity import MeetingActivityEntry
    from app.models.outdoor_visit import OutdoorVisitLog
    from app.models.report import DailyActivityReport
    from app.services.dashboard_service import DashboardService, meeting_count_kind

    assert meeting_count_kind("indoor_cx_count") == "indoor"
    assert meeting_count_kind("indoor_cx_time_minutes") is None
    assert meeting_count_kind("outdoor_visit_count") == "outdoor"
    assert meeting_count_kind("outdoor_time_minutes") is None
    assert meeting_count_kind("Indoor CX") == "indoor" and meeting_count_kind("Outdoor Visit") == "outdoor"

    day = date(2026, 12, 27)
    report = DailyActivityReport(employee_id=employee_user.id, report_date=day)
    db.add(report)
    await db.flush()
    db.add_all([
        MeetingActivityEntry(report_id=report.id, activity_type="indoor_cx_count", total_count=1),
        MeetingActivityEntry(report_id=report.id, activity_type="indoor_cx_time_minutes", total_count=30,
                             total_duration_minutes=30),
        OutdoorVisitLog(employee_id=employee_user.id, visit_date=day, visit_type="indoor", status="completed",
                        departure_time="12:15 PM", return_time="12:45 PM", duration_minutes=30),
    ])
    await db.flush()

    board = await DashboardService(db).get_performance_leaderboard(day, day, employee_user.id)
    row = next(r for r in board.rankings if r.employee_id == employee_user.id)
    assert row.indoor_cx_count == 1
    assert row.call_reduction == 30  # default indoor credit, once
    assert row.dialed_target == row.base_dialed_target - 30


@pytest.mark.asyncio
async def test_outdoor_left_out_of_score_without_a_target(db, employee_user):
    """No outdoor target set: no 0/3 target and its 20% weight goes to the other KPIs."""
    from datetime import date

    from app.models.targets import DailyTargets
    from app.services.dashboard_service import DashboardService

    day = date(2026, 12, 20)
    svc = DashboardService(db)

    row = next(r for r in (await svc.get_performance_leaderboard(day, day, employee_user.id)).rankings
               if r.employee_id == employee_user.id)
    assert row.outdoor_target is None and row.outdoor_pct is None
    expected = round((row.dialed_pct * 0.25 + row.connected_pct * 0.35 + row.collection_pct * 0.20) / 0.80, 1)
    assert row.overall_score_pct == expected

    db.add(DailyTargets(employee_id=employee_user.id, effective_from=date(2026, 12, 1), outdoor_visit_target=2))
    await db.flush()
    row = next(r for r in (await svc.get_performance_leaderboard(day, day, employee_user.id)).rankings
               if r.employee_id == employee_user.id)
    assert row.outdoor_target == 2 and row.outdoor_pct == 0.0
    expected = round(row.dialed_pct * 0.25 + row.connected_pct * 0.35 + row.collection_pct * 0.20, 1)
    assert row.overall_score_pct == expected
