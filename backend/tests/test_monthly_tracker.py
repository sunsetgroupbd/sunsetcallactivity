"""Monthly Tracker — score rules, probable collection plan and admin inputs."""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from unittest.mock import patch

import pytest

from app.core.security import hash_password
from app.models.call_activity import CallActivityEntry
from app.models.lead import Lead
from app.models.meeting_activity import MeetingActivityEntry
from app.models.report import DailyActivityReport, ReportStatus
from app.models.sales_collection import SalesCollectionEntry
from app.models.targets import DailyTargets
from app.models.user import User, UserRole
from app.schemas.monthly_tracker import (
    CheckpointInputValues,
    ClientPlanInputValues,
    MonthlyInputValues,
    TrackerInputsSave,
)
from app.services import monthly_tracker_service as mts
from app.services.monthly_tracker_service import MonthlyTrackerService, working_days_elapsed

TODAY = date(2026, 12, 12)  # Saturday; Fridays so far: 4th, 11th


@pytest.fixture
def no_commit(db, monkeypatch):
    """Services commit; keep tests isolated by turning commits into flushes."""
    monkeypatch.setattr(db, "commit", db.flush)


async def _user(db, name, role=UserRole.EMPLOYEE) -> User:
    slug = name.lower().replace(" ", "")
    u = User(full_name=name, email=f"{slug}@mt.test", username=f"mt_{slug}",
             password_hash=hash_password("x"), role=role, is_active=True, designation="Manager")
    db.add(u)
    await db.flush()
    return u


async def _report(db, emp_id, d, sales=(), calls=None, meetings=None, wp_text=0, wp_calls=0):
    r = DailyActivityReport(employee_id=emp_id, report_date=d, status=ReportStatus.SUBMITTED,
                            whatsapp_package_text_count=wp_text, whatsapp_call_count=wp_calls)
    db.add(r)
    await db.flush()
    for s in sales:
        db.add(SalesCollectionEntry(report_id=r.id, **s))
    for cat, dialed, till in (calls or []):
        db.add(CallActivityEntry(report_id=r.id, lead_category=cat, total_dialed=dialed, till_today_status=till))
    for act, cnt in (meetings or []):
        db.add(MeetingActivityEntry(report_id=r.id, activity_type=act, total_count=cnt))
    await db.flush()
    return r


def test_working_days_elapsed():
    # Dec 2026: 12 days elapsed, Fridays on 4th and 11th => 10 working days
    assert working_days_elapsed(date(2026, 12, 1), date(2026, 12, 31), TODAY, 26) == 10
    assert working_days_elapsed(date(2026, 11, 1), date(2026, 11, 30), TODAY, 26) == 26  # past month
    assert working_days_elapsed(date(2027, 1, 1), date(2027, 1, 31), TODAY, 26) == 0  # future month


@pytest.mark.asyncio
async def test_tracker_scores_plan_and_inputs(db, admin_user, no_commit):
    emp = await _user(db, "MT Exec")
    db.add(DailyTargets(employee_id=emp.id, effective_from=date(2026, 11, 1), sales_target=10000))  # 3,00,000/mo
    db.add(Lead(name="L1", phone="01711000001", source="fair_lead", status="hp",
                assigned_to_id=emp.id, lead_date=date(2026, 12, 1)))
    db.add(Lead(name="L2", phone="01711000002", source="fb_lead", status="p",
                assigned_to_id=emp.id, lead_date=date(2026, 12, 1)))
    db.add(Lead(name="L3", phone="01711000003", source="cold_lead", status="fup",
                assigned_to_id=emp.id, lead_date=date(2026, 12, 1)))

    await _report(db, emp.id, date(2026, 12, 3), sales=[
        # sold to a Fair lead customer (phone match)
        {"category": "new_sales_collection", "amount": Decimal("50000"),
         "customer_name": "Fair Buyer", "customer_phone": "+8801711000001"},
        {"category": "tb_collection", "amount": Decimal("20000"), "customer_name": "Token Cx"},
        {"category": "emi_collection", "amount": Decimal("10000"), "customer_name": "Emi Cx"},
        # PDF sample rows: Expected = (Paid + Unpaid) x Prob%
        {"category": "new_sales_commit_payment_1", "amount": Decimal("30000"), "customer_name": "MD.AZMAN",
         "expected_payment_date": date(2026, 12, 12), "commitment_percentage": 80},
    ], calls=[("high_potential", 900, 1)], meetings=[("indoor_cx_count", 2), ("outdoor_visit_count", 1)],
        wp_text=120, wp_calls=7)
    await _report(db, emp.id, date(2026, 12, 4), sales=[
        {"category": "new_sales_collection", "amount": Decimal("20000"), "customer_name": "MD.AZMAN"},
    ])
    # previous month (history row)
    await _report(db, emp.id, date(2026, 11, 20), sales=[
        {"category": "new_sales_collection", "amount": Decimal("100000"), "customer_name": "Old Cx"},
    ], calls=[("high_potential", 50, 10), ("potential", 0, 30), ("follow_up", 0, 150)])

    svc = MonthlyTrackerService(db)
    with patch.object(mts, "dhaka_today", return_value=TODAY):
        await svc.save_inputs(TrackerInputsSave(
            month="2026-12", employee_id=emp.id,
            monthly=MonthlyInputValues(total_present=10, tb_sh_price=100000, emi_client=5, emi_irregular=2),
            checkpoints=[CheckpointInputValues(checkpoint_day=5, sheet_score=8, hold=1),
                         CheckpointInputValues(checkpoint_day=10, sheet_score=6, cancel=2)],
            plan_rows=[ClientPlanInputValues(customer_key="n:md.azman", project="Sunset City",
                                             unit="A-4", in_out_plan="Indoor")],
        ), admin_user)
        data = await svc.get_report("2026-12", emp.id)

    t = data.trackers[0]
    h = t.header
    assert data.twd == 26 and data.twd_is_default
    assert (h.fair_lead, h.fb_lead, h.other_lead, h.total_lead) == (1, 1, 1, 3)
    assert h.monthly_target == 300000.0 and h.total_present == 10

    # Portfolio: manual EMI client wins, TB dues = price - auto TB collection
    p = t.portfolio
    assert p.emi_client == 5 and p.emi_regular == 3 and p.emi_collected == 10000.0
    assert p.tb_cl_qnty == 1 and "tb_cl_qnty" in p.auto_fields
    assert p.tb_sh_col == 20000.0 and p.tb_sh_dues == 80000.0

    s = t.scores
    collection = Decimal(50000 + 20000 + 20000 + 10000)
    assert s.sales == float(round(collection / 300000 * 50, 1))  # 16.7
    assert s.elapsed_working_days == 10
    call_target = 220 * 10 - 13.75 * 2 - 27.5 * 1
    assert s.call_target == call_target
    assert s.call_part == round(900 / call_target * 16, 1)
    assert s.wp_part == round(120 / 300 * 4, 1)
    assert s.call == round(s.call_part + s.wp_part, 1)
    assert s.indoor == round(2 / 26 * 10, 1) and s.outdoor == round(1 / 26 * 5, 1)
    assert s.attendance == round(10 / 26 * 5, 1)
    assert s.sheet == 7.0 and s.sheet_scores_given == 2
    assert s.marking == round(s.sales + s.call + s.indoor + s.outdoor + s.attendance + s.sheet, 1)

    # Monthly rows: Oct, Nov (snapshot inventory), Dec (live inventory)
    oct_, nov, dec = t.monthly_rows
    assert [r.label for r in t.monthly_rows] == ["Oct 26", "Nov 26", "Dec 26"]
    assert nov.new_sales == 100000.0 and (nov.hp, nov.p, nov.fup, nov.total_active_lead) == (10, 30, 150, 190)
    assert dec.new_sales == 70000.0 and dec.tb == 20000.0 and dec.emi == 10000.0
    assert (dec.hp, dec.p, dec.fup) == (1, 1, 1)
    assert dec.total_calls == 900 and dec.wp_calls == 7 and dec.wp_text == 120
    assert dec.in_done == 2 and dec.out_done == 1
    assert (dec.sold_fair, dec.sold_fb, dec.sold_other) == (1, 0, 1)
    assert (dec.hold, dec.cancel) == (1, 2)

    # Weekly: Till 5th has data + sheet score; Till 15th is running (to date); Till 20th+ is future
    w = {r.label: r for r in t.weekly_rows}
    assert w["Till 5th"].new_sales == 70000.0 and w["Till 5th"].sheet_score == 8.0
    assert w["Till 10th"].cancel == 2
    assert not w["Till 15th"].is_future and w["Till 15th"].total_calls == 900
    assert w["Till 20th"].is_future and w["Till 31st"].is_future

    # Plan: MD.AZMAN paid 20,000 + unpaid 30,000 at 80% => expected 40,000 (PDF formula)
    az = next(r for r in t.plan_rows if r.customer_name == "MD.AZMAN")
    assert (az.paid, az.unpaid, az.prob_pct, az.expected) == (20000.0, 30000.0, 80, 40000.0)
    assert az.project == "Sunset City" and az.unit == "A-4" and az.in_out_plan == "Indoor"
    assert az.next_date_1 == date(2026, 12, 12) and az.is_new_sales
    fair = next(r for r in t.plan_rows if r.customer_name == "Fair Buyer")
    assert fair.lead_status == "HP" and fair.prob_pct == 100 and fair.expected == 50000.0
    assert t.plan_totals.unpaid == 30000.0


@pytest.mark.asyncio
async def test_whatsapp_call_outcome_counts_wp_calls(client, db, employee_user, no_commit):
    from tests.conftest import emp_headers

    headers = await emp_headers(client, employee_user)
    lead = Lead(name="WA Lead", phone="01811000009", source="fb_lead", status="fup",
                assigned_to_id=employee_user.id, lead_date=date(2026, 12, 1))
    db.add(lead)
    await db.flush()

    r = await client.post(f"/api/v1/leads-workflow/{lead.id}/call-outcome",
                          json={"new_status": "nr", "channel": "whatsapp"}, headers=headers)
    assert r.status_code == 200, r.text
    r = await client.post(f"/api/v1/leads-workflow/{lead.id}/call-outcome",
                          json={"new_status": "nr"}, headers=headers)
    assert r.status_code == 200, r.text

    from sqlalchemy import select
    rep = (await db.execute(
        select(DailyActivityReport).where(DailyActivityReport.employee_id == employee_user.id)
    )).scalars().first()
    await db.refresh(rep)
    assert rep.whatsapp_call_count == 1


@pytest.mark.asyncio
async def test_monthly_tracker_endpoints_admin_only(client, admin_user, employee_user, no_commit):
    from tests.conftest import admin_headers, emp_headers

    r = await client.get("/api/v1/monthly-tracker?month=2026-12", headers=await emp_headers(client, employee_user))
    assert r.status_code == 403
    ah = await admin_headers(client, admin_user)
    r = await client.put("/api/v1/monthly-tracker/twd", json={"month": "2026-12", "twd": 25}, headers=ah)
    assert r.status_code == 200 and r.json()["twd"] == 25
    r = await client.get(f"/api/v1/monthly-tracker?month=2026-12&employee_id={employee_user.id}", headers=ah)
    assert r.status_code == 200, r.text
    assert r.json()["twd"] == 25 and len(r.json()["trackers"]) == 1


@pytest.mark.asyncio
async def test_tracker_daily_and_range_view(db, admin_user, no_commit):
    emp = await _user(db, "MT Range")
    db.add(DailyTargets(employee_id=emp.id, effective_from=date(2026, 11, 1), sales_target=10000))  # 3,00,000 / month
    await _report(db, emp.id, date(2026, 12, 3), sales=[
        {"category": "new_sales_collection", "amount": Decimal("31000"), "customer_name": "R1", "customer_phone": "01711999001"},
    ], calls=[("new", 100, None)], meetings=[("indoor_cx_count", 1)], wp_text=30)
    await _report(db, emp.id, date(2026, 12, 9), sales=[
        {"category": "emi_collection", "amount": Decimal("5000"), "customer_name": "R2", "customer_phone": "01711999002"},
    ], calls=[("new", 50, None)])
    await _report(db, emp.id, date(2026, 12, 12), calls=[("new", 70, None)])

    with patch.object(mts, "dhaka_today", return_value=TODAY):
        svc = MonthlyTrackerService(db)
        full = await svc.get_report("2026-12", emp.id)
        day = await svc.get_report("2026-12", emp.id, date(2026, 12, 3), date(2026, 12, 3))
        rng = await svc.get_report("2026-12", emp.id, date(2026, 12, 1), date(2026, 12, 10))

    assert full.is_partial_period is False and full.trackers[0].period_row is None

    # Single day: only the 3rd
    assert day.is_partial_period and day.period_days == 1 and day.period_label == "03 Dec 2026"
    t = day.trackers[0]
    assert t.period_row.new_sales == 31000 and t.period_row.emi == 0 and t.period_row.total_calls == 100
    assert t.period_row.tg == 10000  # daily target × 1 day
    assert t.scores.sales == 50  # 31,000 of a 10,000 one-day target, capped
    assert t.header.total_present == 1  # a daily report that day
    assert t.scores.attendance == 5  # 1 of 1 working day
    assert t.weekly_rows == []  # no checkpoint on the 3rd

    # 1–10 Dec: 3rd + 9th, 9 working days (4th Friday excluded) — 12th not included
    t = rng.trackers[0]
    assert rng.period_label == "01 Dec – 10 Dec 2026"
    assert t.period_row.total_calls == 150 and t.period_row.emi == 5000
    assert t.header.total_present == 2
    assert t.scores.attendance == round(2 / 9 * 5, 1)
    assert [r.label for r in t.weekly_rows] == ["Till 5th", "Till 10th"]
    assert t.weekly_rows[1].total_calls == 150
    # monthly 3-month table is unchanged by the range
    assert t.monthly_rows[-1].total_calls == 220
