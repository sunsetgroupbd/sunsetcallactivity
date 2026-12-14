"""Monthly Tracker — per-employee one-page scorecard (Sunset Group template).

Auto values come from employee entries (daily reports, calls, meetings, sales,
leads, targets). Values the system does not capture yet are read from the
admin-input tables in ``app.models.scorecard`` (Tracker Inputs page).

Score rules (total 100, each part capped at its maximum):
    Sales (50)      = (New Sales + TB + EMI this month) / Monthly Target x 50
    Call (20)       = Call part (16) + WP Text part (4)
        Call part   : target = 220 x elapsed working days
                      - 13.75 per Indoor - 27.5 per Outdoor; score = dialed / target x 16
        WP part     : target = 30 texts x elapsed working days; score = texts / target x 4
    Indoor (10)     = Indoor done / TWD x 10
    Outdoor (5)     = Outdoor done / TWD x 5
    Attendance (5)  = Total Present / TWD x 5   (blank present => 0)
    Sheet (10)      = average of the checkpoint sheet scores Admin has given
TWD = total working days of the month (Admin setting, default 26).
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from functools import lru_cache
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Dict, Iterable, List, Optional, Set, Tuple
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.call_activity import CallActivityEntry
from app.models.lead import Lead
from app.models.meeting_activity import MeetingActivityEntry
from app.models.report import DailyActivityReport
from app.models.sales_collection import SalesCollectionEntry
from app.models.scorecard import (
    ScorecardCheckpointInput,
    ScorecardClientPlanInput,
    ScorecardMonthlyInput,
)
from app.models.team import Team
from app.models.user import User, UserRole
from app.repositories.settings_repo import SettingsRepository
from app.schemas.monthly_tracker import (
    CheckpointInputValues,
    ClientPlanInputValues,
    EmployeeTracker,
    MonthlyInputValues,
    MonthlyTrackerResponse,
    TrackerAutoValues,
    TrackerHeader,
    TrackerInputsResponse,
    TrackerInputsSave,
    TrackerMetricsRow,
    TrackerPlanRow,
    TrackerPlanTotals,
    TrackerPortfolio,
    TrackerScores,
)
from app.services.executive_collection_service import ExecutiveCollectionService
from app.services.performance_collection_service import PerformanceCollectionService
from app.services.sales_service import COMMITMENT_CATEGORIES

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
LeadInfo = Tuple[str, str]  # (source, status), lower-case
ZERO = Decimal("0")
DEFAULT_TWD = 26
TWD_NAMESPACE = "scorecard"

NEW_SALES_CATS = {"new_sales", "new_sales_collection"}
TB_CATS = {"tb_collection"}
EMI_CATS = {"emi_collection"}
ACTUAL_CATS = NEW_SALES_CATS | TB_CATS | EMI_CATS | {"other_collection"}
NEW_SALES_COMMIT_PREFIX = "new_sales_commit"
TB_COMMIT_MARKERS = ("tb_commit", "token_to_booking")
EMI_COMMIT_PREFIX = "emi_commit"

CALLS_PER_DAY = Decimal("220")
INDOOR_CALL_CREDIT = Decimal("13.75")
OUTDOOR_CALL_CREDIT = Decimal("27.5")
WP_TEXTS_PER_DAY = Decimal("30")

MANUAL_MONTHLY_FIELDS = list(MonthlyInputValues.model_fields.keys())


def dhaka_today() -> date:
    return datetime.now(DHAKA_TZ).date()


def parse_month(month: str) -> Tuple[date, date]:
    try:
        y, m = (int(x) for x in month.split("-"))
        start = date(y, m, 1)
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="month must be YYYY-MM")
    return start, date(y, m, calendar.monthrange(y, m)[1])


def shift_month(d: date, delta: int) -> date:
    idx = d.year * 12 + (d.month - 1) + delta
    return date(idx // 12, idx % 12 + 1, 1)


def ordinal(n: int) -> str:
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def checkpoint_days(month_end: date) -> List[int]:
    return [5, 10, 15, 20, 25, month_end.day]


@lru_cache(maxsize=65536)
def normalize_phone(phone: Optional[str]) -> str:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    return digits[-10:] if len(digits) >= 7 else ""


@dataclass(slots=True)
class LiteCall:
    lead_category: Optional[str]
    total_dialed: Optional[int]
    till_today_status: Optional[int]
    slot_10am_1pm: Optional[int]
    slot_2pm_5pm: Optional[int]
    slot_5pm_6pm: Optional[int]


@dataclass(slots=True)
class LiteMeeting:
    activity_type: Optional[str]
    total_count: Optional[int]
    slot_10am_1pm: Optional[int]
    slot_2pm_5pm: Optional[int]
    slot_5pm_6pm: Optional[int]


@dataclass(slots=True)
class LiteSale:
    id: int
    category: Optional[str]
    amount: Optional[Decimal]
    customer_name: Optional[str]
    customer_phone: Optional[str]


@dataclass(slots=True)
class LiteReport:
    """Read-only report row with only the fields the tracker needs (much cheaper than ORM objects)."""
    id: int
    employee_id: int
    report_date: date
    whatsapp_call_count: int
    whatsapp_package_text_count: int
    call_entries: List[LiteCall] = field(default_factory=list)
    meeting_entries: List[LiteMeeting] = field(default_factory=list)
    sales_collection_entries: List[LiteSale] = field(default_factory=list)


def customer_key(entry: SalesCollectionEntry) -> Optional[str]:
    phone = normalize_phone(entry.customer_phone)
    if phone:
        return f"p:{phone}"
    name = (entry.customer_name or "").strip().lower()
    return f"n:{name}" if name else None


def working_days_elapsed(month_start: date, month_end: date, as_of: date, twd: int) -> int:
    """Working days passed (Fridays excluded), capped at TWD. Past months => TWD."""
    if as_of < month_start:
        return 0
    if as_of >= month_end:
        return twd
    days = sum(1 for d in range(1, as_of.day + 1) if date(as_of.year, as_of.month, d).weekday() != 4)
    return min(days, twd)


def working_days_between(start: date, end: date) -> int:
    """Working days (Fridays excluded) in [start, end]."""
    if end < start:
        return 0
    return sum(1 for i in range((end - start).days + 1) if (start + timedelta(days=i)).weekday() != 4)


def cap(value: Decimal, maximum: int) -> float:
    v = max(ZERO, min(Decimal(maximum), value))
    return float(round(v, 1))


def money(v: Decimal) -> float:
    return float(v.quantize(Decimal("0.01")))


@dataclass
class PeriodMetrics:
    new_sales: Decimal = ZERO
    tb: Decimal = ZERO
    emi: Decimal = ZERO
    total_calls: int = 0
    wp_calls: int = 0
    wp_text: int = 0
    in_done: int = 0
    out_done: int = 0
    sold: Dict[str, Set[str]] = field(default_factory=lambda: {"fair": set(), "fb": set(), "other": set()})
    emi_customers: Set[str] = field(default_factory=set)
    tb_customers: Set[str] = field(default_factory=set)

    @property
    def collection(self) -> Decimal:
        return self.new_sales + self.tb + self.emi


class MonthlyTrackerService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.settings_repo = SettingsRepository(db)

    # ── TWD ──────────────────────────────────────────────────────────────────
    async def get_twd(self, month: str) -> Tuple[int, bool]:
        s = await self.settings_repo.get(TWD_NAMESPACE, f"twd:{month}")
        if s and s.value:
            try:
                return max(1, min(31, int(s.value))), False
            except ValueError:
                pass
        return DEFAULT_TWD, True

    async def set_twd(self, month: str, twd: Optional[int]) -> Tuple[int, bool]:
        parse_month(month)
        if twd is None:
            await self.settings_repo.delete(TWD_NAMESPACE, f"twd:{month}")
        else:
            await self.settings_repo.upsert(
                TWD_NAMESPACE, f"twd:{month}", str(twd), "Total working days (Monthly Tracker)"
            )
        await self.db.commit()
        return await self.get_twd(month)

    # ── Report ───────────────────────────────────────────────────────────────
    async def get_report(
        self,
        month: str,
        employee_id: Optional[int] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
    ) -> MonthlyTrackerResponse:
        month_start, month_end = parse_month(month)
        today = dhaka_today()
        as_of = min(today, month_end)
        twd, twd_default = await self.get_twd(month)

        # Daily / date-range view: a period inside the month (default = whole month)
        p_start, p_end = month_start, month_end
        if date_from or date_to:
            a, b = date_from or date_to, date_to or date_from
            if a > b:
                a, b = b, a
            p_start = min(max(a, month_start), month_end)
            p_end = min(max(b, month_start), month_end)
        partial = not (p_start == month_start and p_end == month_end)
        p_data_end = min(p_end, as_of)  # no data after today
        period_days = (p_end - p_start).days + 1
        if not partial:
            period_label = f"{calendar.month_name[month_start.month]} {month_start.year}"
        elif p_start == p_end:
            period_label = p_start.strftime("%d %b %Y")
        else:
            period_label = f"{p_start.strftime('%d %b')} – {p_end.strftime('%d %b %Y')}"

        employees = await self._load_employees(employee_id)
        emp_ids = [e.id for e in employees]
        history_start = shift_month(month_start, -2)

        reports = await self._load_reports(emp_ids, history_start, month_end)
        commitments = await self._load_commitments_due(emp_ids, month_start, month_end)
        lead_by_phone = await self._load_lead_phone_map()
        owned_leads = await self._load_owned_leads(emp_ids)
        monthly_inputs, checkpoint_inputs, plan_inputs = await self._load_inputs(emp_ids, month)

        hist_months = [shift_month(month_start, -2), shift_month(month_start, -1), month_start]
        hist_ends = [date(m.year, m.month, calendar.monthrange(m.year, m.month)[1]) for m in hist_months]
        hist_month_keys = [m.strftime("%Y-%m") for m in hist_months]
        history_inputs = await self._load_checkpoint_inputs(emp_ids, hist_month_keys[:2])

        # Targets per month (Mgt Given Target convention of the Executive Collection Sheet)
        exec_svc = ExecutiveCollectionService(self.db)
        month_targets: List[Dict[int, Decimal]] = []
        for ms, me in zip(hist_months, hist_ends):
            start_t, _latest = await exec_svc._resolve_monthly_targets(emp_ids, ms, min(me, max(as_of, ms)))
            month_targets.append(start_t)

        # Hierarchy lookups
        all_users = list((await self.db.execute(select(User))).scalars().all())
        user_lookup = {u.id: u for u in all_users}
        team_lookup = {t.id: t for t in (await self.db.execute(select(Team))).scalars().all()}
        perf_svc = PerformanceCollectionService(self.db)

        reports_by_emp: Dict[int, List[LiteReport]] = {}
        for r in reports:
            reports_by_emp.setdefault(r.employee_id, []).append(r)

        trackers: List[EmployeeTracker] = []
        for emp in employees:
            emp_reports = reports_by_emp.get(emp.id, [])
            mi = monthly_inputs.get(emp.id)
            cps = checkpoint_inputs.get(emp.id, {})
            target = month_targets[2].get(emp.id, ZERO)

            # The same period (e.g. 1st → today) is needed by several blocks: compute once.
            metrics_cache: Dict[Tuple[date, date], PeriodMetrics] = {}

            def metrics(start: date, end: date, _reports=emp_reports, _cache=metrics_cache) -> PeriodMetrics:
                k = (start, end)
                if k not in _cache:
                    _cache[k] = self._metrics(_reports, start, end, lead_by_phone)
                return _cache[k]

            if partial:
                mtd = metrics(p_start, p_data_end) if p_data_end >= p_start else PeriodMetrics()
                # Monthly target = daily target × 30, so a period's target = daily target × its days
                period_target = min(target, target * Decimal(period_days) / Decimal(30))
            else:
                mtd = metrics(month_start, as_of)
                period_target = target

            # Header
            tl_name, co_name, team_name = perf_svc._resolve_hierarchy_names(emp, user_lookup, team_lookup)
            leads = owned_leads.get(emp.id, [])
            fb = sum(1 for src, _st in leads if "fb" in src or "facebook" in src)
            fair = sum(1 for src, _st in leads if "fair" in src)
            header = TrackerHeader(
                employee_id=emp.id,
                name=emp.full_name,
                job_id=str(emp.id),
                tl_name=tl_name,
                co_name=co_name,
                position=emp.designation or (emp.role.value.replace("_", " ").title() if emp.role else ""),
                team_name=team_name,
                fb_lead=fb,
                fair_lead=fair,
                other_lead=len(leads) - fb - fair,
                total_lead=len(leads),
                twd=twd,
                total_present=mi.total_present if mi else None,
                monthly_target=money(target),
            )

            portfolio = self._portfolio(mi, mtd)
            if partial:
                # Range: present = days with a daily report; denominators = working days in the range
                wd = working_days_between(p_start, p_data_end)
                present_days = len({r.report_date for r in emp_reports if p_start <= r.report_date <= p_data_end})
                header.total_present = present_days
                range_cps = {d: c for d, c in cps.items() if p_start.day <= d <= p_end.day}
                scores = self._score_parts(mtd, period_target, wd, wd, present_days, range_cps)
            else:
                ewd = working_days_elapsed(month_start, month_end, as_of, twd)
                scores = self._score_parts(mtd, target, ewd, twd, header.total_present, cps)

            # Monthly Performance (3 months)
            monthly_rows: List[TrackerMetricsRow] = []
            for idx, (ms, me) in enumerate(zip(hist_months, hist_ends)):
                end = min(me, as_of) if idx == 2 else me
                m = metrics(ms, end) if end >= ms else PeriodMetrics()
                month_cps = cps if idx == 2 else history_inputs.get((emp.id, hist_month_keys[idx]), {})
                hold, cancel = self._latest_hold_cancel(month_cps)
                inventory = self._lead_inventory(
                    emp_reports, ms, end, leads if (idx == 2 and month_start <= today <= month_end) else None
                )
                monthly_rows.append(
                    self._row(
                        ms.strftime("%b %y"), month_targets[idx].get(emp.id, ZERO), m,
                        hold=hold, cancel=cancel, inventory=inventory,
                    )
                )

            # Weekly checkpoints (cumulative from the 1st)
            weekly_rows: List[TrackerMetricsRow] = []
            days = checkpoint_days(month_end)
            if partial:  # only checkpoints inside the range, counted from the range start
                days = [d for d in days if p_start.day <= d <= p_end.day]
            prev_day = p_start.day - 1 if partial else 0
            for day in days:
                label = f"Till {ordinal(day)}"
                cp = cps.get(day)
                is_future = as_of < month_start or (prev_day >= as_of.day and as_of < month_end)
                if is_future:
                    weekly_rows.append(TrackerMetricsRow(label=label, is_future=True))
                else:
                    cp_end = min(date(month_start.year, month_start.month, day), as_of)
                    m = metrics(p_start, cp_end)
                    tg = target * Decimal(day - p_start.day + 1) / Decimal(month_end.day)
                    row = self._row(
                        label, tg, m,
                        hold=cp.hold if cp else None,
                        cancel=cp.cancel if cp else None,
                    )
                    row.sheet_score = float(cp.sheet_score) if cp and cp.sheet_score is not None else None
                    weekly_rows.append(row)
                prev_day = day

            emp_commitments = commitments.get(emp.id, [])
            if partial:
                emp_commitments = [
                    c for c in emp_commitments
                    if c.expected_payment_date and p_start <= c.expected_payment_date <= p_end
                ]
            plan_rows, plan_totals = self._plan(
                emp.id, emp_reports, emp_commitments, p_start, p_end, today,
                lead_by_phone, plan_inputs.get(emp.id, {}),
            )

            period_row = None
            if partial:
                inventory = self._lead_inventory(emp_reports, p_start, p_data_end, None)
                hold, cancel = self._latest_hold_cancel(range_cps)
                period_row = self._row(period_label, period_target, mtd, hold=hold, cancel=cancel, inventory=inventory)

            trackers.append(
                EmployeeTracker(
                    header=header,
                    portfolio=portfolio,
                    scores=scores,
                    monthly_rows=monthly_rows,
                    weekly_rows=weekly_rows,
                    plan_rows=plan_rows,
                    plan_totals=plan_totals,
                    period_row=period_row,
                )
            )

        return MonthlyTrackerResponse(
            month=month,
            month_label=f"{calendar.month_name[month_start.month]} {month_start.year}",
            as_of=as_of,
            twd=twd,
            twd_is_default=twd_default,
            date_from=p_start,
            date_to=p_end,
            is_partial_period=partial,
            period_days=period_days,
            period_label=period_label,
            trackers=trackers,
        )

    # ── Metrics ──────────────────────────────────────────────────────────────
    @staticmethod
    def _metrics(
        reports: Iterable[LiteReport],
        start: date,
        end: date,
        lead_by_phone: Dict[str, LeadInfo],
    ) -> PeriodMetrics:
        m = PeriodMetrics()
        for r in reports:
            if not (start <= r.report_date <= end):
                continue
            m.wp_calls += r.whatsapp_call_count or 0
            m.wp_text += r.whatsapp_package_text_count or 0
            for ce in r.call_entries:
                slots = (ce.slot_10am_1pm or 0) + (ce.slot_2pm_5pm or 0) + (ce.slot_5pm_6pm or 0)
                m.total_calls += ce.total_dialed if ce.total_dialed is not None else slots
            for me in r.meeting_entries:
                act = (me.activity_type or "").lower()
                if any(w in act for w in ("time", "minute", "duration")):
                    continue
                val = me.total_count if me.total_count is not None else (
                    (me.slot_10am_1pm or 0) + (me.slot_2pm_5pm or 0) + (me.slot_5pm_6pm or 0)
                )
                if "outdoor" in act:
                    m.out_done += val
                elif "indoor" in act or act in ("cx", "indoor_cx"):
                    m.in_done += val
            for se in r.sales_collection_entries:
                cat = (se.category or "").lower()
                amt = Decimal(str(se.amount or 0))
                key = customer_key(se) or f"e:{se.id}"
                if cat in NEW_SALES_CATS:
                    m.new_sales += amt
                    lead = lead_by_phone.get(normalize_phone(se.customer_phone))
                    src = lead[0] if lead else ""
                    bucket = "fair" if "fair" in src else "fb" if ("fb" in src or "facebook" in src) else "other"
                    m.sold[bucket].add(key)
                elif cat in TB_CATS:
                    m.tb += amt
                    m.tb_customers.add(key)
                elif cat in EMI_CATS:
                    m.emi += amt
                    m.emi_customers.add(key)
        return m

    @staticmethod
    def _row(
        label: str,
        tg: Decimal,
        m: PeriodMetrics,
        hold: Optional[int] = None,
        cancel: Optional[int] = None,
        inventory: Optional[Tuple[int, int, int]] = None,
    ) -> TrackerMetricsRow:
        row = TrackerMetricsRow(
            label=label,
            tg=money(tg),
            new_sales=money(m.new_sales),
            tb=money(m.tb),
            emi=money(m.emi),
            total_calls=m.total_calls,
            wp_calls=m.wp_calls,
            wp_text=m.wp_text,
            hold=hold,
            cancel=cancel,
            in_done=m.in_done,
            out_done=m.out_done,
            sold_fair=len(m.sold["fair"]),
            sold_fb=len(m.sold["fb"]),
            sold_other=len(m.sold["other"]),
        )
        if inventory is not None:
            row.hp, row.p, row.fup = inventory
            row.total_active_lead = sum(inventory)
        return row

    @staticmethod
    def _lead_inventory(
        reports: List[LiteReport],
        start: date,
        end: date,
        live_leads: Optional[List[LeadInfo]],
    ) -> Optional[Tuple[int, int, int]]:
        """HP / P / Fup lead inventory: live for the running month, else last call-sheet snapshot."""
        if live_leads is not None:
            def count(st: str) -> int:
                return sum(1 for _src, s in live_leads if s == st)
            return count("hp"), count("p"), count("fup")
        in_period = [r for r in reports if start <= r.report_date <= end and r.call_entries]
        if not in_period:
            return None
        last = max(in_period, key=lambda r: r.report_date)
        snap = {(ce.lead_category or "").lower(): ce.till_today_status or 0 for ce in last.call_entries}
        return snap.get("high_potential", 0), snap.get("potential", 0), snap.get("follow_up", 0)

    @staticmethod
    def _latest_hold_cancel(cps: Dict[int, ScorecardCheckpointInput]) -> Tuple[Optional[int], Optional[int]]:
        hold = cancel = None
        for day in sorted(cps):
            if cps[day].hold is not None:
                hold = cps[day].hold
            if cps[day].cancel is not None:
                cancel = cps[day].cancel
        return hold, cancel

    # ── Portfolio block ──────────────────────────────────────────────────────
    @staticmethod
    def _portfolio(mi: Optional[ScorecardMonthlyInput], mtd: PeriodMetrics) -> TrackerPortfolio:
        def dec(v) -> Optional[Decimal]:
            return Decimal(str(v)) if v is not None else None

        def f(v: Optional[Decimal]) -> Optional[float]:
            return money(v) if v is not None else None

        auto: List[str] = ["emi_collected"]
        emi_client = mi.emi_client if mi and mi.emi_client is not None else None
        if emi_client is None:
            emi_client = len(mtd.emi_customers)
            auto.append("emi_client")
        emi_irregular = mi.emi_irregular if mi else None

        tb_cl = mi.tb_cl_qnty if mi and mi.tb_cl_qnty is not None else None
        if tb_cl is None:
            tb_cl = len(mtd.tb_customers)
            auto.append("tb_cl_qnty")
        tb_col = dec(mi.tb_sh_col) if mi and mi.tb_sh_col is not None else None
        if tb_col is None:
            tb_col = mtd.tb
            auto.append("tb_sh_col")
        tb_price = dec(mi.tb_sh_price) if mi else None

        irtb_price = dec(mi.irtb_cl_sh_price) if mi else None
        irtb_col = dec(mi.irtb_sh_col) if mi else None
        ctb_price = dec(mi.ctb_cl_sh_price) if mi else None
        ctb_col = dec(mi.ctb_sh_col) if mi else None

        def dues(price: Optional[Decimal], col: Optional[Decimal]) -> Optional[float]:
            return money(price - (col or ZERO)) if price is not None else None

        return TrackerPortfolio(
            emi_client=emi_client,
            emi_monthly=f(dec(mi.emi_monthly)) if mi else None,
            emi_collected=money(mtd.emi),
            emi_irregular=emi_irregular,
            emi_irregular_amount=f(dec(mi.emi_irregular_amount)) if mi else None,
            emi_regular=(emi_client - emi_irregular) if emi_irregular is not None else None,
            tb_cl_qnty=tb_cl,
            tb_sh_qnty=mi.tb_sh_qnty if mi else None,
            tb_sh_price=f(tb_price),
            tb_sh_col=f(tb_col),
            tb_sh_dues=dues(tb_price, tb_col),
            irtb_cl_qnty=mi.irtb_cl_qnty if mi else None,
            irtb_cl_sh_price=f(irtb_price),
            irtb_sh_col=f(irtb_col),
            irtb_sh_dues=dues(irtb_price, irtb_col),
            ctb_cl_qnty=mi.ctb_cl_qnty if mi else None,
            ctb_cl_sh_price=f(ctb_price),
            ctb_sh_col=f(ctb_col),
            ctb_sh_dues=dues(ctb_price, ctb_col),
            auto_fields=auto,
        )

    # ── Scores ───────────────────────────────────────────────────────────────
    @staticmethod
    def _score_parts(
        mtd: PeriodMetrics,
        target: Decimal,
        ewd: int,
        denom_days: int,
        present: Optional[int],
        cps: Dict[int, ScorecardCheckpointInput],
    ) -> TrackerScores:
        """ewd = working days for the call / WP quota; denom_days = TWD (month) or range working days."""
        twd_d = Decimal(denom_days) if denom_days > 0 else Decimal(1)

        sales = mtd.collection / target * 50 if target > 0 else ZERO

        call_target = CALLS_PER_DAY * ewd - INDOOR_CALL_CREDIT * mtd.in_done - OUTDOOR_CALL_CREDIT * mtd.out_done
        if ewd == 0:
            call_part = ZERO
        elif call_target <= 0:
            call_part = Decimal(16)  # meetings/visits covered the whole calling quota
        else:
            call_part = Decimal(mtd.total_calls) / call_target * 16

        wp_target = WP_TEXTS_PER_DAY * ewd
        wp_part = Decimal(mtd.wp_text) / wp_target * 4 if wp_target > 0 else ZERO

        indoor = Decimal(mtd.in_done) / twd_d * 10
        outdoor = Decimal(mtd.out_done) / twd_d * 5
        attendance = Decimal(present) / twd_d * 5 if present is not None else ZERO

        given = [Decimal(str(c.sheet_score)) for c in cps.values() if c.sheet_score is not None]
        sheet = sum(given, ZERO) / len(given) if given else ZERO

        parts = {
            "sales": cap(sales, 50),
            "call_part": cap(call_part, 16),
            "wp_part": cap(wp_part, 4),
            "indoor": cap(indoor, 10),
            "outdoor": cap(outdoor, 5),
            "attendance": cap(attendance, 5),
            "sheet": cap(sheet, 10),
        }
        call = round(min(20.0, parts["call_part"] + parts["wp_part"]), 1)
        marking = min(
            100.0,
            parts["sales"] + call + parts["indoor"] + parts["outdoor"] + parts["attendance"] + parts["sheet"],
        )
        return TrackerScores(
            sheet=parts["sheet"],
            call=call,
            call_part=parts["call_part"],
            wp_part=parts["wp_part"],
            indoor=parts["indoor"],
            outdoor=parts["outdoor"],
            sales=parts["sales"],
            attendance=parts["attendance"],
            marking=round(marking, 1),
            elapsed_working_days=ewd,
            call_target=float(max(call_target, ZERO)),
            wp_target=float(wp_target),
            sheet_scores_given=len(given),
        )

    # ── Probable collection plan ─────────────────────────────────────────────
    @staticmethod
    def _plan(
        emp_id: int,
        reports: List[LiteReport],
        commitments: List[SalesCollectionEntry],
        month_start: date,
        month_end: date,
        today: date,
        lead_by_phone: Dict[str, LeadInfo],
        plan_inputs: Dict[str, ScorecardClientPlanInput],
    ) -> Tuple[List[TrackerPlanRow], TrackerPlanTotals]:
        @dataclass
        class Acc:
            name: str = ""
            phone: Optional[str] = None
            paid: Decimal = ZERO
            unpaid: Decimal = ZERO
            paid_dates: List[date] = field(default_factory=list)
            due: List[Tuple[date, Optional[int], Optional[str]]] = field(default_factory=list)
            new_sales: bool = False
            tb: Decimal = ZERO
            emi: Decimal = ZERO
            remarks: Optional[str] = None

        accs: Dict[str, Acc] = {}

        def acc_for(se: SalesCollectionEntry) -> Optional[Acc]:
            key = customer_key(se)
            if key is None:
                return None
            a = accs.setdefault(key, Acc())
            if se.customer_name and se.customer_name.strip():
                a.name = se.customer_name.strip()
            if se.customer_phone:
                a.phone = se.customer_phone
            return a

        for r in reports:
            if not (month_start <= r.report_date <= month_end):
                continue
            for se in r.sales_collection_entries:
                cat = (se.category or "").lower()
                if cat not in ACTUAL_CATS:
                    continue
                a = acc_for(se)
                if a is None:
                    continue
                amt = Decimal(str(se.amount or 0))
                a.paid += amt
                a.paid_dates.append(r.report_date)
                if cat in NEW_SALES_CATS:
                    a.new_sales = True
                elif cat in TB_CATS:
                    a.tb += amt
                elif cat in EMI_CATS:
                    a.emi += amt

        for se in commitments:
            a = acc_for(se)
            if a is None or se.expected_payment_date is None:
                continue
            cat = (se.category or "").lower()
            amt = Decimal(str(se.amount or 0))
            a.unpaid += amt
            note = (se.notes or se.description or "").strip() or None
            a.due.append((se.expected_payment_date, se.commitment_percentage, note))
            if cat.startswith(NEW_SALES_COMMIT_PREFIX):
                a.new_sales = True
            elif any(mk in cat for mk in TB_COMMIT_MARKERS):
                a.tb += amt
            elif cat.startswith(EMI_COMMIT_PREFIX):
                a.emi += amt

        rows: List[TrackerPlanRow] = []
        for key, a in accs.items():
            due_sorted = sorted(a.due, key=lambda d: d[0])
            due_dates = sorted({d[0] for d in due_sorted})
            upcoming = [d for d in due_dates if d >= today] or due_dates
            next_1 = upcoming[0] if upcoming else None
            next_2 = next((d for d in due_dates if next_1 and d > next_1), None)
            collection_date = due_dates[0] if due_dates else (max(a.paid_dates) if a.paid_dates else None)

            prob: Optional[int] = None
            for d, pct, _note in due_sorted:
                if pct is not None:
                    prob = pct
                    break
            if prob is None and not due_sorted and a.paid > 0:
                prob = 100
            remarks = next((n for _d, _p, n in reversed(due_sorted) if n), None)
            expected = (a.paid + a.unpaid) * Decimal(prob) / 100 if prob is not None else ZERO

            lead = lead_by_phone.get(normalize_phone(a.phone))
            inp = plan_inputs.get(key)
            rows.append(
                TrackerPlanRow(
                    customer_key=key,
                    customer_name=a.name or (a.phone or "Unknown"),
                    customer_phone=a.phone,
                    project=inp.project if inp else None,
                    package_name=inp.package_name if inp else None,
                    unit=inp.unit if inp else None,
                    paid=money(a.paid),
                    unpaid=money(a.unpaid),
                    collection_date=collection_date,
                    next_date_1=next_1,
                    next_date_2=next_2,
                    in_out_plan=inp.in_out_plan if inp else None,
                    date_1=inp.date_1 if inp else None,
                    date_2=inp.date_2 if inp else None,
                    is_new_sales=a.new_sales,
                    tb_amount=money(a.tb),
                    emi_amount=money(a.emi),
                    lead_status=lead[1].upper() if lead and lead[1] else None,
                    prob_pct=prob,
                    expected=money(expected),
                    remarks=remarks,
                )
            )

        rows.sort(key=lambda r: (r.collection_date or date.max, r.customer_name.lower()))
        totals = TrackerPlanTotals(
            count=len(rows),
            paid=round(sum(r.paid for r in rows), 2),
            unpaid=round(sum(r.unpaid for r in rows), 2),
            expected=round(sum(r.expected for r in rows), 2),
            tb=round(sum(r.tb_amount for r in rows), 2),
            emi=round(sum(r.emi_amount for r in rows), 2),
        )
        return rows, totals

    # ── Loaders ──────────────────────────────────────────────────────────────
    async def _load_employees(self, employee_id: Optional[int]) -> List[User]:
        stmt = (
            select(User)
            .where(User.is_active.is_(True), User.role.notin_([UserRole.ADMIN, UserRole.SUB_ADMIN]))
            .order_by(User.full_name.asc())
        )
        if employee_id is not None:
            stmt = select(User).where(User.id == employee_id)
        users = list((await self.db.execute(stmt)).scalars().all())
        if employee_id is not None and not users:
            raise HTTPException(status_code=404, detail="Employee not found")
        return users

    async def _load_reports(self, emp_ids: List[int], start: date, end: date) -> List[LiteReport]:
        """Reports in [start, end] with their call / meeting / sales rows, loaded as plain columns."""
        if not emp_ids:
            return []
        R = DailyActivityReport
        in_scope = (R.employee_id.in_(emp_ids), R.report_date >= start, R.report_date <= end)
        by_id: Dict[int, LiteReport] = {}
        for rid, eid, rdate, wpc, wpt in (await self.db.execute(
            select(R.id, R.employee_id, R.report_date, R.whatsapp_call_count, R.whatsapp_package_text_count)
            .where(*in_scope)
            .order_by(R.report_date)
        )).all():
            by_id[rid] = LiteReport(rid, eid, rdate, wpc or 0, wpt or 0)
        if not by_id:
            return []

        C = CallActivityEntry
        for row in (await self.db.execute(
            select(C.report_id, C.lead_category, C.total_dialed, C.till_today_status,
                   C.slot_10am_1pm, C.slot_2pm_5pm, C.slot_5pm_6pm)
            .join(R, C.report_id == R.id).where(*in_scope)
        )).all():
            by_id[row[0]].call_entries.append(LiteCall(*row[1:]))

        M = MeetingActivityEntry
        for row in (await self.db.execute(
            select(M.report_id, M.activity_type, M.total_count,
                   M.slot_10am_1pm, M.slot_2pm_5pm, M.slot_5pm_6pm)
            .join(R, M.report_id == R.id).where(*in_scope)
        )).all():
            by_id[row[0]].meeting_entries.append(LiteMeeting(*row[1:]))

        SE = SalesCollectionEntry
        for row in (await self.db.execute(
            select(SE.report_id, SE.id, SE.category, SE.amount, SE.customer_name, SE.customer_phone)
            .join(R, SE.report_id == R.id).where(*in_scope)
        )).all():
            by_id[row[0]].sales_collection_entries.append(LiteSale(*row[1:]))

        return list(by_id.values())

    async def _load_commitments_due(
        self, emp_ids: List[int], start: date, end: date
    ) -> Dict[int, List[SalesCollectionEntry]]:
        out: Dict[int, List[SalesCollectionEntry]] = {}
        if not emp_ids:
            return out
        stmt = (
            select(SalesCollectionEntry, DailyActivityReport.employee_id)
            .join(DailyActivityReport, SalesCollectionEntry.report_id == DailyActivityReport.id)
            .where(
                DailyActivityReport.employee_id.in_(emp_ids),
                SalesCollectionEntry.category.in_(COMMITMENT_CATEGORIES),
                SalesCollectionEntry.expected_payment_date >= start,
                SalesCollectionEntry.expected_payment_date <= end,
            )
        )
        for se, eid in (await self.db.execute(stmt)).all():
            out.setdefault(eid, []).append(se)
        return out

    async def _load_lead_phone_map(self) -> Dict[str, LeadInfo]:
        """Normalized phone -> (source, status) of the most recently updated lead."""
        stmt = (
            select(Lead.phone, Lead.source, Lead.status)
            .where(Lead.is_active.is_(True))
            .order_by(Lead.updated_at.asc())
        )
        out: Dict[str, LeadInfo] = {}
        for phone, src, st in (await self.db.execute(stmt)).all():
            key = normalize_phone(phone)
            if key:
                out[key] = ((src or "").lower(), (st or "").lower())
        return out

    async def _load_owned_leads(self, emp_ids: List[int]) -> Dict[int, List[LeadInfo]]:
        """Active, not-onboarded leads owned by each employee as (source, status)."""
        out: Dict[int, List[LeadInfo]] = {}
        if not emp_ids:
            return out
        stmt = select(Lead.assigned_to_id, Lead.source, Lead.status).where(
            Lead.assigned_to_id.in_(emp_ids),
            Lead.is_active.is_(True),
            Lead.is_onboarded.is_(False),
        )
        for eid, src, st in (await self.db.execute(stmt)).all():
            out.setdefault(eid, []).append(((src or "").lower(), (st or "").lower()))
        return out

    async def _load_inputs(self, emp_ids: List[int], month: str):
        monthly: Dict[int, ScorecardMonthlyInput] = {}
        plans: Dict[int, Dict[str, ScorecardClientPlanInput]] = {}
        if not emp_ids:
            return monthly, {}, plans
        for mi in (await self.db.execute(
            select(ScorecardMonthlyInput).where(
                ScorecardMonthlyInput.employee_id.in_(emp_ids), ScorecardMonthlyInput.month == month
            )
        )).scalars().all():
            monthly[mi.employee_id] = mi
        cps = await self._load_checkpoint_inputs(emp_ids, [month])
        checkpoints = {eid: v for (eid, _m), v in cps.items()}
        for pi in (await self.db.execute(
            select(ScorecardClientPlanInput).where(
                ScorecardClientPlanInput.employee_id.in_(emp_ids), ScorecardClientPlanInput.month == month
            )
        )).scalars().all():
            plans.setdefault(pi.employee_id, {})[pi.customer_key] = pi
        return monthly, checkpoints, plans

    async def _load_checkpoint_inputs(
        self, emp_ids: List[int], months: List[str]
    ) -> Dict[Tuple[int, str], Dict[int, ScorecardCheckpointInput]]:
        out: Dict[Tuple[int, str], Dict[int, ScorecardCheckpointInput]] = {}
        if not emp_ids or not months:
            return out
        stmt = select(ScorecardCheckpointInput).where(
            ScorecardCheckpointInput.employee_id.in_(emp_ids),
            ScorecardCheckpointInput.month.in_(months),
        )
        for c in (await self.db.execute(stmt)).scalars().all():
            out.setdefault((c.employee_id, c.month), {})[c.checkpoint_day] = c
        return out

    # ── Admin inputs ─────────────────────────────────────────────────────────
    async def get_inputs(self, month: str, employee_id: int) -> TrackerInputsResponse:
        report = await self.get_report(month, employee_id)
        tracker = report.trackers[0]
        month_start, month_end = parse_month(month)
        monthly_inputs, checkpoint_inputs, _plans = await self._load_inputs([employee_id], month)
        mi = monthly_inputs.get(employee_id)
        cps = checkpoint_inputs.get(employee_id, {})

        monthly = MonthlyInputValues(
            **{
                k: (float(getattr(mi, k)) if isinstance(getattr(mi, k), Decimal) else getattr(mi, k))
                for k in MANUAL_MONTHLY_FIELDS
            }
        ) if mi else MonthlyInputValues()

        checkpoints = [
            CheckpointInputValues(
                checkpoint_day=day,
                label=f"Till {ordinal(day)}",
                sheet_score=float(cps[day].sheet_score) if day in cps and cps[day].sheet_score is not None else None,
                hold=cps[day].hold if day in cps else None,
                cancel=cps[day].cancel if day in cps else None,
            )
            for day in checkpoint_days(month_end)
        ]

        plan_rows = [
            ClientPlanInputValues(
                customer_key=r.customer_key,
                customer_name=r.customer_name,
                paid=r.paid,
                unpaid=r.unpaid,
                collection_date=r.collection_date,
                project=r.project,
                package_name=r.package_name,
                unit=r.unit,
                in_out_plan=r.in_out_plan,
                date_1=r.date_1,
                date_2=r.date_2,
            )
            for r in tracker.plan_rows
        ]

        mtd = self._metrics(
            await self._load_reports([employee_id], month_start, min(dhaka_today(), month_end)),
            month_start, min(dhaka_today(), month_end), {},
        )
        return TrackerInputsResponse(
            month=month,
            employee_id=employee_id,
            employee_name=tracker.header.name,
            twd=report.twd,
            twd_is_default=report.twd_is_default,
            monthly=monthly,
            checkpoints=checkpoints,
            plan_rows=plan_rows,
            auto=TrackerAutoValues(
                emi_client=len(mtd.emi_customers),
                emi_collected=money(mtd.emi),
                tb_cl_qnty=len(mtd.tb_customers),
                tb_sh_col=money(mtd.tb),
            ),
        )

    async def save_inputs(self, payload: TrackerInputsSave, current_user: User) -> TrackerInputsResponse:
        _start, month_end = parse_month(payload.month)
        emp = await self.db.get(User, payload.employee_id)
        if emp is None:
            raise HTTPException(status_code=404, detail="Employee not found")

        mi = (await self.db.execute(
            select(ScorecardMonthlyInput).where(
                ScorecardMonthlyInput.employee_id == payload.employee_id,
                ScorecardMonthlyInput.month == payload.month,
            )
        )).scalar_one_or_none()
        if mi is None:
            mi = ScorecardMonthlyInput(employee_id=payload.employee_id, month=payload.month)
            self.db.add(mi)
        for k in MANUAL_MONTHLY_FIELDS:
            v = getattr(payload.monthly, k)
            setattr(mi, k, Decimal(str(v)) if isinstance(v, float) else v)
        mi.updated_by_id = current_user.id

        valid_days = set(checkpoint_days(month_end))
        existing_cps = (await self._load_checkpoint_inputs([payload.employee_id], [payload.month])).get(
            (payload.employee_id, payload.month), {}
        )
        for cp in payload.checkpoints:
            if cp.checkpoint_day not in valid_days:
                continue
            row = existing_cps.get(cp.checkpoint_day)
            if row is None:
                row = ScorecardCheckpointInput(
                    employee_id=payload.employee_id, month=payload.month, checkpoint_day=cp.checkpoint_day
                )
                self.db.add(row)
            row.sheet_score = Decimal(str(cp.sheet_score)) if cp.sheet_score is not None else None
            row.hold = cp.hold
            row.cancel = cp.cancel

        existing_plans = {
            p.customer_key: p
            for p in (await self.db.execute(
                select(ScorecardClientPlanInput).where(
                    ScorecardClientPlanInput.employee_id == payload.employee_id,
                    ScorecardClientPlanInput.month == payload.month,
                )
            )).scalars().all()
        }
        for pr in payload.plan_rows:
            row = existing_plans.get(pr.customer_key)
            if row is None:
                row = ScorecardClientPlanInput(
                    employee_id=payload.employee_id, month=payload.month, customer_key=pr.customer_key
                )
                self.db.add(row)
            row.project = (pr.project or "").strip() or None
            row.package_name = (pr.package_name or "").strip() or None
            row.unit = (pr.unit or "").strip() or None
            row.in_out_plan = (pr.in_out_plan or "").strip() or None
            row.date_1 = pr.date_1
            row.date_2 = pr.date_2

        await self.db.commit()
        return await self.get_inputs(payload.month, payload.employee_id)
