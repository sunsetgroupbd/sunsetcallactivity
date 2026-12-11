"""Executive Wise Collection Sheet — formulas must match the management Excel sheet."""
from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from app.core.security import hash_password
from app.models.report import DailyActivityReport, ReportStatus
from app.models.sales_collection import SalesCollectionEntry
from app.models.targets import DailyTargets
from app.models.team import Team
from app.models.user import User, UserRole
from app.services.executive_collection_service import (
    ExecutiveCollectionService,
    _default_expect_window,
)


async def _user(db, name, role=UserRole.EMPLOYEE, team_id=None, manager_id=None, **kw) -> User:
    slug = name.lower().replace(" ", "")
    u = User(
        full_name=name,
        email=f"{slug}@ec.test",
        username=f"ec_{slug}",
        password_hash=hash_password("x"),
        role=role,
        is_active=True,
        team_id=team_id,
        reporting_manager_id=manager_id,
        **kw,
    )
    db.add(u)
    await db.flush()
    return u


async def _report(db, emp_id, d, entries):
    r = DailyActivityReport(employee_id=emp_id, report_date=d, status=ReportStatus.SUBMITTED)
    db.add(r)
    await db.flush()
    for e in entries:
        db.add(SalesCollectionEntry(report_id=r.id, **e))
    await db.flush()


@pytest.mark.asyncio
async def test_executive_collection_matches_excel_formulas(db):
    team = Team(name="EC Test Group", director_name="Director X", display_order=1, is_active=True)
    db.add(team)
    await db.flush()

    co = await _user(db, "EC Manager", role=UserRole.CO, team_id=team.id,
                     designation="Manager", client_count=4, client_share_count=4)
    ex = await _user(db, "EC Executive", team_id=team.id, manager_id=co.id,
                     designation="Jr.Executive", client_count=6, client_share_count=10)

    # Daily targets (Settings stores per-day): 50,000/day => 1,500,000/month.
    # Revised mid-month to 60,000/day => New Mgt Given Target 1,800,000.
    db.add(DailyTargets(employee_id=co.id, effective_from=date(2026, 11, 1), sales_target=50000))
    db.add(DailyTargets(employee_id=co.id, effective_from=date(2026, 12, 5), sales_target=60000))
    # Executive's first target only starts mid-month => used as both targets.
    db.add(DailyTargets(employee_id=ex.id, effective_from=date(2026, 12, 3), sales_target=10000))

    await _report(db, co.id, date(2026, 12, 2), [
        {"category": "new_sales_collection", "amount": Decimal("100000"), "customer_name": "Cust A", "customer_phone": "01711000001"},
        {"category": "new_sales_collection", "amount": Decimal("40000"), "customer_name": "Cust A", "customer_phone": "+8801711000001"},
        {"category": "tb_collection", "amount": Decimal("20000"), "customer_name": "Cust B"},
        {"category": "emi_collection", "amount": Decimal("15000")},
        # Commitments are never counted as collection, only as Expected (by due date)
        {"category": "new_sales_commit_payment_1", "amount": Decimal("300000"),
         "expected_payment_date": date(2026, 12, 7)},
        {"category": "emi_commit_payment_1", "amount": Decimal("50000"),
         "expected_payment_date": date(2026, 12, 20)},
    ])
    await _report(db, co.id, date(2026, 12, 7), [
        {"category": "emi_collection", "amount": Decimal("10000")},
    ])
    # Last month — excluded from December month-to-date
    await _report(db, co.id, date(2026, 11, 28), [
        {"category": "new_sales_collection", "amount": Decimal("999999")},
    ])
    # After report date — excluded from month-to-date
    await _report(db, ex.id, date(2026, 12, 9), [
        {"category": "new_sales_collection", "amount": Decimal("5000")},
    ])

    data = await ExecutiveCollectionService(db).get_report_data(
        report_date=date(2026, 12, 8), team_id=team.id
    )

    assert data.date_display == "08.12.26"
    assert data.days_in_month == 31 and data.days_elapsed == 8
    assert (data.expect_from, data.expect_to) == (date(2026, 12, 6), date(2026, 12, 10))

    tg = data.teams[0]
    assert tg.team_name == "EC Test Group"
    cg = tg.co_groups[0]
    assert cg.co_name == "EC Manager"
    mgr, exe = cg.rows
    assert mgr.sl_no == 1 and mgr.is_manager and mgr.name == "EC Manager"
    assert exe.sl_no == 2

    assert mgr.client == 4 and mgr.share == 4
    assert mgr.mgt_given_target == 1_500_000.0
    assert mgr.new_mgt_given_target == 1_800_000.0
    # New Sales includes token money; Achieved = New Sales
    assert mgr.new_sales == 160_000.0
    assert mgr.achieved == 160_000.0
    assert mgr.emi == 25_000.0
    assert mgr.total_collection == 185_000.0
    assert mgr.token == 1          # Cust B
    assert mgr.sold_share == 1     # Cust A (same phone, two payments)
    assert mgr.achievement_pct == round(160_000 / 1_500_000 * 100, 1)
    # Dues = G/31*8 - H
    assert mgr.dues == round(1_500_000 / 31 * 8 - 160_000, 2)

    # Expectation window 06-10 Dec: commitment due 7 Dec; achieved = collections reported 6-10 Dec
    assert mgr.expected == 300_000.0
    assert mgr.expected_achieved == 10_000.0
    assert mgr.expected_dues == 290_000.0

    assert exe.mgt_given_target == 300_000.0 == exe.new_mgt_given_target
    assert exe.new_sales == 0.0
    assert exe.dues == round(300_000 / 31 * 8, 2)

    # C.O total = sum of rows; team & grand totals roll up
    assert cg.totals.mgt_given_target == 1_800_000.0
    assert cg.totals.dues == round(1_800_000 / 31 * 8 - 160_000, 2)
    assert tg.totals.total_collection == 185_000.0
    assert data.grand_total.expected == 300_000.0


@pytest.mark.asyncio
async def test_custom_expectation_window(db):
    emp = await _user(db, "EC Window Emp")
    await _report(db, emp.id, date(2026, 12, 1), [
        {"category": "tb_commit_payment_1", "amount": Decimal("70000"),
         "expected_payment_date": date(2026, 12, 20)},
    ])
    data = await ExecutiveCollectionService(db).get_report_data(
        report_date=date(2026, 12, 8), expect_from=date(2026, 12, 15), expect_to=date(2026, 12, 25)
    )
    row = next(r for t in data.teams for g in t.co_groups for r in g.rows if r.employee_id == emp.id)
    assert row.expected == 70_000.0
    assert data.expected_label == "Expected 15-25.12.26"


def test_default_expectation_window_blocks():
    assert _default_expect_window(date(2026, 12, 3)) == (date(2026, 12, 1), date(2026, 12, 5))
    assert _default_expect_window(date(2026, 12, 30)) == (date(2026, 12, 26), date(2026, 12, 31))
    assert _default_expect_window(date(2026, 2, 27)) == (date(2026, 2, 26), date(2026, 2, 28))
