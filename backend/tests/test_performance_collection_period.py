"""Performance & Collection report — daily / date-range view."""
from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from app.core.security import hash_password
from app.models.report import DailyActivityReport, ReportStatus
from app.models.sales_collection import SalesCollectionEntry
from app.models.targets import DailyTargets
from app.models.user import User, UserRole
from app.services.performance_collection_service import PerformanceCollectionService


@pytest.fixture
def no_commit(db, monkeypatch):
    monkeypatch.setattr(db, "commit", db.flush)


async def _setup(db) -> User:
    emp = User(full_name="PC Exec", email="pcexec@pc.test", username="pc_exec",
               password_hash=hash_password("x"), role=UserRole.EMPLOYEE, is_active=True)
    db.add(emp)
    await db.flush()
    db.add(DailyTargets(employee_id=emp.id, effective_from=date(2026, 11, 1), sales_target=10000))
    for d, amt in ((date(2026, 12, 3), "50000"), (date(2026, 12, 10), "20000")):
        r = DailyActivityReport(employee_id=emp.id, report_date=d, status=ReportStatus.SUBMITTED)
        db.add(r)
        await db.flush()
        db.add(SalesCollectionEntry(report_id=r.id, category="new_sales_collection", amount=Decimal(amt),
                                    customer_name=f"CX {d.day}", customer_phone=f"0171100{d.day:04d}"))
    await db.flush()
    return emp


@pytest.mark.asyncio
async def test_daily_and_range_views(db, admin_user, no_commit):
    emp = await _setup(db)
    svc = PerformanceCollectionService(db)

    full = await svc.get_report_data(current_user=admin_user, month_str="2026-12", employee_id=emp.id)
    assert full.is_partial_period is False
    assert full.monthly_performances[0].target_sales == Decimal("300000")
    assert full.monthly_performances[0].actual_new_sales == Decimal("50000") + Decimal("20000")

    day = await svc.get_report_data(current_user=admin_user, month_str="2026-12", employee_id=emp.id,
                                    date_from=date(2026, 12, 3), date_to=date(2026, 12, 3))
    perf = day.monthly_performances[0]
    assert day.is_partial_period is True and day.period_days == 1
    assert day.month == "03 Dec 2026"
    assert perf.target_sales == Decimal("10000.00")  # one day's target
    assert perf.actual_new_sales == Decimal("50000")
    assert len(day.customer_collections) == 1  # ledger only has that day
    assert perf.intervals == [] and day.company_intervals == []  # milestones are month-only
    assert len(full.monthly_performances[0].intervals) == 6
    # history months keep their full monthly target
    assert perf.history_months[0].target_sales == Decimal("300000")

    rng = await svc.get_report_data(current_user=admin_user, month_str="2026-12", employee_id=emp.id,
                                    date_from=date(2026, 12, 1), date_to=date(2027, 1, 5))
    assert rng.date_to == date(2026, 12, 31)  # clamped to the month
    assert rng.period_days == 31 and rng.is_partial_period is False
