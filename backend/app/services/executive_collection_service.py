"""Executive Wise Collection Report Service.

Builds the management "Executive Wise Collection Sheet" in the same layout and
with the same formulas as the paper / Excel sheet used by management:

Month-to-date sheet (as of ``report_date``):
    Mgt Given Target   = monthly New Sales target in effect on the 1st of the month
                         (daily ``sales_target`` x 30, same convention as Settings)
    New Mgt Given Target = monthly New Sales target in effect on ``report_date``
                         (differs only if the target was revised mid-month)
    New Sales          = new_sales_collection + tb_collection (token/booking money)
    EMI                = emi_collection
    Total Collection   = New Sales + EMI + other_collection
    Achieved           = New Sales (month-to-date)
    Achievement %      = Achieved / Mgt Given Target
    Dues               = Mgt Given Target / days_in_month * day - Achieved
                         (pro-rata shortfall till date; negative = ahead of pace)
    Token              = distinct customers with tb_collection this month
    Sold Share         = distinct customers with new_sales_collection this month

Expectation sheet (``expect_from`` .. ``expect_to``):
    Expected           = commitments whose expected_payment_date falls in the window
    Achieved           = actual collections reported in the window
    Dues               = Expected - Achieved
"""
from __future__ import annotations

import calendar
from datetime import date, datetime
from decimal import Decimal
from typing import Dict, Iterable, List, Optional, Set, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.report import DailyActivityReport
from app.models.sales_collection import SalesCollectionEntry
from app.models.targets import DailyTargets
from app.repositories.targets_repo import SALES_FIELDS
from app.models.team import Team
from app.models.user import User, UserRole
from app.schemas.executive_collection_report import (
    COGroup,
    ExecutiveCollectionReportResponse,
    ExecutiveCollectionRow,
    TeamGroup,
)
from app.services.sales_service import COMMITMENT_CATEGORIES

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
DAYS_PER_MONTH_TARGET = Decimal("30")  # daily target -> monthly target (Settings convention)
ZERO = Decimal("0")

NEW_SALES_CATEGORIES = {"new_sales", "new_sales_collection"}
TOKEN_CATEGORIES = {"tb_collection"}
EMI_CATEGORIES = {"emi_collection"}
OTHER_CATEGORIES = {"other_collection"}
ACTUAL_CATEGORIES = NEW_SALES_CATEGORIES | TOKEN_CATEGORIES | EMI_CATEGORIES | OTHER_CATEGORIES


def _dhaka_today() -> date:
    return datetime.now(DHAKA_TZ).date()


def _money(v: Decimal) -> float:
    return float(v.quantize(Decimal("0.01")))


def _customer_key(entry: SalesCollectionEntry) -> str:
    """Identify a customer by phone, else name, else the entry itself."""
    phone = "".join(ch for ch in (entry.customer_phone or "") if ch.isdigit())
    if phone:
        return f"p:{phone[-10:]}"
    name = (entry.customer_name or "").strip().lower()
    if name:
        return f"n:{name}"
    return f"e:{entry.id}"


def _default_expect_window(d: date) -> Tuple[date, date]:
    """5-day review block containing ``d`` (1-5, 6-10, ..., 26-end of month)."""
    last_day = calendar.monthrange(d.year, d.month)[1]
    start_day = min(((d.day - 1) // 5) * 5 + 1, 26)
    end_day = last_day if start_day == 26 else start_day + 4
    return date(d.year, d.month, start_day), date(d.year, d.month, end_day)


class ExecutiveCollectionService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_report_data(
        self,
        report_date: Optional[date] = None,
        team_id: Optional[int] = None,
        expect_from: Optional[date] = None,
        expect_to: Optional[date] = None,
    ) -> ExecutiveCollectionReportResponse:
        target_date = report_date or _dhaka_today()
        month_start = date(target_date.year, target_date.month, 1)
        days_in_month = calendar.monthrange(target_date.year, target_date.month)[1]
        days_elapsed = target_date.day
        month_display = f"{calendar.month_name[target_date.month]} {target_date.year}"
        date_display = target_date.strftime("%d.%m.%y")
        date_range_label = f"01-{target_date.day:02d} {target_date.strftime('%b')}. Achieved"

        if expect_from is None and expect_to is None:
            expect_from, expect_to = _default_expect_window(target_date)
        elif expect_from is None:
            expect_from = expect_to
        elif expect_to is None:
            expect_to = expect_from
        assert expect_from is not None and expect_to is not None
        if expect_from > expect_to:
            expect_from, expect_to = expect_to, expect_from
        if expect_from.month == expect_to.month and expect_from.year == expect_to.year:
            expected_label = f"Expected {expect_from.day:02d}-{expect_to.strftime('%d.%m.%y')}"
        else:
            expected_label = f"Expected {expect_from.strftime('%d.%m.%y')}-{expect_to.strftime('%d.%m.%y')}"

        # 1. Teams
        teams_stmt = select(Team).where(Team.is_active.is_(True)).order_by(Team.display_order.asc(), Team.name.asc())
        if team_id:
            teams_stmt = teams_stmt.where(Team.id == team_id)
        teams = list((await self.db.execute(teams_stmt)).scalars().all())

        # 2. Users (exclude system Admin and Sub-Admin accounts)
        users_stmt = (
            select(User)
            .options(selectinload(User.team), selectinload(User.reporting_manager))
            .where(
                User.is_active.is_(True),
                User.role.notin_([UserRole.ADMIN, UserRole.SUB_ADMIN]),
            )
            .order_by(User.full_name.asc())
        )
        if team_id:
            users_stmt = users_stmt.where(User.team_id == team_id)
        all_users = list((await self.db.execute(users_stmt)).scalars().all())
        user_map: Dict[int, User] = {u.id: u for u in all_users}
        emp_ids = [u.id for u in all_users]

        # 3. Targets
        start_targets, latest_targets = await self._resolve_monthly_targets(
            emp_ids, month_start, target_date
        )

        # 4. Actual collections (month-to-date and expectation window)
        new_sales: Dict[int, Decimal] = {uid: ZERO for uid in emp_ids}
        emi: Dict[int, Decimal] = {uid: ZERO for uid in emp_ids}
        other: Dict[int, Decimal] = {uid: ZERO for uid in emp_ids}
        token_customers: Dict[int, Set[str]] = {uid: set() for uid in emp_ids}
        sold_customers: Dict[int, Set[str]] = {uid: set() for uid in emp_ids}
        window_achieved: Dict[int, Decimal] = {uid: ZERO for uid in emp_ids}
        expected: Dict[int, Decimal] = {uid: ZERO for uid in emp_ids}

        if emp_ids:
            coll_from = min(month_start, expect_from)
            coll_to = max(target_date, expect_to)
            coll_stmt = (
                select(SalesCollectionEntry, DailyActivityReport.employee_id, DailyActivityReport.report_date)
                .join(DailyActivityReport, SalesCollectionEntry.report_id == DailyActivityReport.id)
                .where(
                    DailyActivityReport.employee_id.in_(emp_ids),
                    DailyActivityReport.report_date >= coll_from,
                    DailyActivityReport.report_date <= coll_to,
                    SalesCollectionEntry.category.in_(ACTUAL_CATEGORIES),
                )
            )
            for entry, eid, rdate in (await self.db.execute(coll_stmt)).all():
                cat = (entry.category or "").lower()
                amt = Decimal(str(entry.amount or 0))

                if expect_from <= rdate <= expect_to:
                    window_achieved[eid] += amt

                if not (month_start <= rdate <= target_date):
                    continue
                if cat in NEW_SALES_CATEGORIES:
                    new_sales[eid] += amt
                    sold_customers[eid].add(_customer_key(entry))
                elif cat in TOKEN_CATEGORIES:
                    new_sales[eid] += amt
                    token_customers[eid].add(_customer_key(entry))
                elif cat in EMI_CATEGORIES:
                    emi[eid] += amt
                elif cat in OTHER_CATEGORIES:
                    other[eid] += amt

            # Commitments due within the expectation window
            commit_stmt = (
                select(SalesCollectionEntry.amount, DailyActivityReport.employee_id)
                .join(DailyActivityReport, SalesCollectionEntry.report_id == DailyActivityReport.id)
                .where(
                    DailyActivityReport.employee_id.in_(emp_ids),
                    SalesCollectionEntry.category.in_(COMMITMENT_CATEGORIES),
                    SalesCollectionEntry.expected_payment_date >= expect_from,
                    SalesCollectionEntry.expected_payment_date <= expect_to,
                )
            )
            for amount, eid in (await self.db.execute(commit_stmt)).all():
                expected[eid] += Decimal(str(amount or 0))

        # 5. Build one row per user
        user_rows: Dict[int, ExecutiveCollectionRow] = {}
        for u in all_users:
            tgt = start_targets.get(u.id, ZERO)
            new_tgt = latest_targets.get(u.id, ZERO)
            ns = new_sales[u.id]
            em = emi[u.id]
            ot = other[u.id]
            achieved = ns
            prorata = tgt / Decimal(days_in_month) * Decimal(days_elapsed)
            exp = expected[u.id]
            exp_ach = window_achieved[u.id]

            user_rows[u.id] = ExecutiveCollectionRow(
                employee_id=u.id,
                name=u.full_name,
                position=u.designation or (u.role.value.replace("_", " ").title() if u.role else ""),
                is_manager=u.role in (UserRole.TL, UserRole.CO),
                client=u.client_count or 0,
                share=u.client_share_count or 0,
                new_mgt_given_target=_money(new_tgt),
                mgt_given_target=_money(tgt),
                achieved=_money(achieved),
                achievement_pct=round(float(achieved / tgt * 100), 1) if tgt > 0 else 0.0,
                dues=_money(prorata - achieved),
                token=len(token_customers[u.id]),
                sold_share=len(sold_customers[u.id]),
                new_sales=_money(ns),
                emi=_money(em),
                other_collection=_money(ot),
                total_collection=_money(ns + em + ot),
                expected=_money(exp),
                expected_achieved=_money(exp_ach),
                expected_dues=_money(exp - exp_ach),
            )

        # 6. Group into Teams and C.O.s
        team_members_map: Dict[Optional[int], List[User]] = {}
        for u in all_users:
            team_members_map.setdefault(u.team_id, []).append(u)

        team_groups: List[TeamGroup] = []
        all_team_entries: List[Tuple[Optional[int], str, Optional[str]]] = [
            (t.id, t.name, t.director_name) for t in teams
        ]
        if team_members_map.get(None):
            all_team_entries.append((None, "Unassigned", None))

        def manager_groups(members: List[User], tid: Optional[int]) -> Tuple[List[COGroup], List[User]]:
            """One group per manager (C.O. or T.L.) with their people; and who is left over."""
            # Group members by C.O. (reporting_manager_id)
            co_buckets: Dict[Optional[int], List[User]] = {}
            for m in members:
                co_buckets.setdefault(m.reporting_manager_id, []).append(m)

            # A C.O. is someone with members reporting to them, or an explicit TL/CO role
            co_manager_ids: List[int] = [cid for cid, subs in co_buckets.items() if cid is not None and subs]
            for m in members:
                if m.role in (UserRole.TL, UserRole.CO) and m.id not in co_manager_ids:
                    co_manager_ids.append(m.id)

            co_groups: List[COGroup] = []
            handled_user_ids: Set[int] = set()

            for co_id in co_manager_ids:
                co_user = user_map.get(co_id)
                co_name = co_user.full_name if co_user else f"C.O. ID #{co_id}"
                co_desig = (co_user.designation or co_user.role.value.upper()) if co_user else "Manager"

                co_rows: List[ExecutiveCollectionRow] = []
                # The C.O. is the first row of their own group (as on the paper sheet)
                if co_user and co_user.id in user_rows and co_user.team_id == tid and co_user.id not in handled_user_ids:
                    r = user_rows[co_user.id].model_copy()
                    r.is_manager = True
                    co_rows.append(r)
                    handled_user_ids.add(co_user.id)

                for sub in co_buckets.get(co_id, []):
                    if sub.id != co_id and sub.id in user_rows and sub.id not in handled_user_ids:
                        co_rows.append(user_rows[sub.id].model_copy())
                        handled_user_ids.add(sub.id)

                if co_rows:
                    for idx, row in enumerate(co_rows, start=1):
                        row.sl_no = idx
                    co_groups.append(
                        COGroup(
                            co_id=co_id,
                            co_name=co_name,
                            co_designation=co_desig,
                            rows=co_rows,
                            totals=self._sum_rows(co_rows, "C.O Total", days_in_month, days_elapsed),
                        )
                    )

            return co_groups, [m for m in members if m.id not in handled_user_ids]

        for tid, tname, director in all_team_entries:
            members = team_members_map.get(tid, [])
            if not members:
                continue

            # Group members by their manager (C.O. or T.L.), as on the paper sheet
            co_groups, remaining = manager_groups(members, tid)

            # No group: managers with their people are independent teams; the rest is unassigned
            if tid is None:
                if co_groups:
                    team_groups.append(
                        TeamGroup(
                            team_id=None,
                            team_name="Independent Teams (no group)",
                            director_name=None,
                            co_groups=co_groups,
                            totals=self._sum_rows(
                                [g.totals for g in co_groups], "Independent Teams Total", days_in_month, days_elapsed
                            ),
                        )
                    )
                unassigned_rows = self._numbered(user_rows[m.id] for m in remaining if m.id in user_rows)
                if unassigned_rows:
                    group_total = self._sum_rows(unassigned_rows, "Unassigned Total", days_in_month, days_elapsed)
                    team_groups.append(
                        TeamGroup(
                            team_id=None,
                            team_name="Unassigned Staff",
                            director_name=None,
                            co_groups=[
                                COGroup(
                                    co_id=None,
                                    co_name="Unassigned Staff (Assign Team in Employees Page)",
                                    co_designation="",
                                    rows=unassigned_rows,
                                    totals=group_total,
                                )
                            ],
                            totals=group_total,
                        )
                    )
                continue

            # Remaining team members without a C.O.
            other_rows = self._numbered(user_rows[m.id] for m in remaining if m.id in user_rows)
            if other_rows:
                grp_label = "Direct Members Total" if co_groups else f"{tname} Total"
                co_groups.append(
                    COGroup(
                        co_id=None,
                        co_name=f"{tname} Direct Members" if co_groups else tname,
                        co_designation="",
                        rows=other_rows,
                        totals=self._sum_rows(other_rows, grp_label, days_in_month, days_elapsed),
                    )
                )

            if co_groups:
                team_groups.append(
                    TeamGroup(
                        team_id=tid,
                        team_name=tname,
                        director_name=director,
                        co_groups=co_groups,
                        totals=self._sum_rows(
                            [g.totals for g in co_groups], f"{tname} Total", days_in_month, days_elapsed
                        ),
                    )
                )

        grand_total = self._sum_rows(
            [tg.totals for tg in team_groups], "Grand Total", days_in_month, days_elapsed
        )

        return ExecutiveCollectionReportResponse(
            report_date=target_date,
            date_display=date_display,
            month_display=month_display,
            date_range_label=date_range_label,
            days_elapsed=days_elapsed,
            days_in_month=days_in_month,
            expect_from=expect_from,
            expect_to=expect_to,
            expected_label=expected_label,
            teams=team_groups,
            grand_total=grand_total,
        )

    async def _resolve_monthly_targets(
        self, emp_ids: List[int], month_start: date, report_date: date
    ) -> Tuple[Dict[int, Decimal], Dict[int, Decimal]]:
        """
        Return (mgt_given_target, new_mgt_given_target) per employee as monthly BDT.

        * new_mgt_given_target: latest New Sales target in effect on report_date.
        * mgt_given_target: target in effect on the 1st of the month; if none existed
          yet, the first target that became effective during the month.
        Employee-specific targets win over the company-wide default (employee_id NULL),
        and for equal effective dates the newest target id wins.
        """
        if not emp_ids:
            return {}, {}

        stmt = (
            select(DailyTargets)
            .where(
                or_(DailyTargets.employee_id.in_(emp_ids), DailyTargets.employee_id.is_(None)),
                DailyTargets.effective_from <= report_date,
            )
            .order_by(DailyTargets.effective_from.desc(), DailyTargets.id.desc())
        )
        # newest first; only rows that set a sales target (call targets are separate)
        rows = [
            t
            for t in (await self.db.execute(stmt)).scalars().all()
            if any(getattr(t, f) is not None for f in SALES_FIELDS)
        ]

        by_emp: Dict[Optional[int], List[DailyTargets]] = {}
        for t in rows:
            by_emp.setdefault(t.employee_id, []).append(t)

        def monthly(t: Optional[DailyTargets]) -> Decimal:
            if t is None or t.sales_target is None:
                return ZERO
            return Decimal(str(t.sales_target)) * DAYS_PER_MONTH_TARGET

        def latest_on(targets: List[DailyTargets], cutoff: date) -> Optional[DailyTargets]:
            return next((t for t in targets if t.effective_from <= cutoff), None)

        def first_in_month(targets: List[DailyTargets]) -> Optional[DailyTargets]:
            in_month = [t for t in targets if month_start <= t.effective_from <= report_date]
            if not in_month:
                return None
            earliest = min(t.effective_from for t in in_month)
            return next(t for t in in_month if t.effective_from == earliest)  # newest id first

        global_targets = by_emp.get(None, [])
        start_targets: Dict[int, Decimal] = {}
        latest_targets: Dict[int, Decimal] = {}
        for eid in emp_ids:
            own = by_emp.get(eid, [])
            latest = latest_on(own, report_date) or latest_on(global_targets, report_date)
            start = (
                latest_on(own, month_start)
                or first_in_month(own)
                or latest_on(global_targets, month_start)
                or first_in_month(global_targets)
            )
            latest_targets[eid] = monthly(latest)
            start_targets[eid] = monthly(start)
        return start_targets, latest_targets

    @staticmethod
    def _numbered(rows: Iterable[ExecutiveCollectionRow]) -> List[ExecutiveCollectionRow]:
        out: List[ExecutiveCollectionRow] = []
        for idx, r in enumerate(rows, start=1):
            c = r.model_copy()
            c.sl_no = idx
            out.append(c)
        return out

    @staticmethod
    def _sum_rows(
        rows: List[ExecutiveCollectionRow], label: str, days_in_month: int, days_elapsed: int
    ) -> ExecutiveCollectionRow:
        def dsum(attr: str) -> Decimal:
            return sum((Decimal(str(getattr(r, attr))) for r in rows), ZERO)

        tgt = dsum("mgt_given_target")
        achieved = dsum("achieved")
        new_sales = dsum("new_sales")
        emi = dsum("emi")
        other = dsum("other_collection")
        exp = dsum("expected")
        exp_ach = dsum("expected_achieved")
        prorata = tgt / Decimal(days_in_month) * Decimal(days_elapsed)

        return ExecutiveCollectionRow(
            name=label,
            position="",
            is_manager=False,
            client=sum(r.client for r in rows),
            share=sum(r.share for r in rows),
            new_mgt_given_target=_money(dsum("new_mgt_given_target")),
            mgt_given_target=_money(tgt),
            achieved=_money(achieved),
            achievement_pct=round(float(achieved / tgt * 100), 1) if tgt > 0 else 0.0,
            dues=_money(prorata - achieved),
            token=sum(r.token for r in rows),
            sold_share=sum(r.sold_share for r in rows),
            new_sales=_money(new_sales),
            emi=_money(emi),
            other_collection=_money(other),
            total_collection=_money(new_sales + emi + other),
            expected=_money(exp),
            expected_achieved=_money(exp_ach),
            expected_dues=_money(exp - exp_ach),
        )
