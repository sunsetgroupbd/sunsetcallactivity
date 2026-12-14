"""Schemas for the Monthly Tracker (per-employee scorecard) report and its admin inputs."""
from __future__ import annotations

from datetime import date
from typing import List, Optional

from pydantic import BaseModel, Field


class TrackerHeader(BaseModel):
    employee_id: int
    name: str
    job_id: str
    tl_name: Optional[str] = None
    co_name: Optional[str] = None
    position: str = ""
    team_name: Optional[str] = None
    fb_lead: int = 0
    fair_lead: int = 0
    other_lead: int = 0
    total_lead: int = 0
    twd: int = 26
    total_present: Optional[int] = None
    monthly_target: float = 0.0


class TrackerPortfolio(BaseModel):
    """EMI / TB / IRTB / CTB block. ``auto_fields`` lists values derived from entries."""
    emi_client: Optional[int] = None
    emi_monthly: Optional[float] = None
    emi_collected: float = 0.0
    emi_irregular: Optional[int] = None
    emi_irregular_amount: Optional[float] = None
    emi_regular: Optional[int] = None

    tb_cl_qnty: Optional[int] = None
    tb_sh_qnty: Optional[int] = None
    tb_sh_price: Optional[float] = None
    tb_sh_col: Optional[float] = None
    tb_sh_dues: Optional[float] = None

    irtb_cl_qnty: Optional[int] = None
    irtb_cl_sh_price: Optional[float] = None
    irtb_sh_col: Optional[float] = None
    irtb_sh_dues: Optional[float] = None

    ctb_cl_qnty: Optional[int] = None
    ctb_cl_sh_price: Optional[float] = None
    ctb_sh_col: Optional[float] = None
    ctb_sh_dues: Optional[float] = None

    auto_fields: List[str] = Field(default_factory=list)


class TrackerScores(BaseModel):
    sheet: float = 0.0
    call: float = 0.0
    call_part: float = 0.0
    wp_part: float = 0.0
    indoor: float = 0.0
    outdoor: float = 0.0
    sales: float = 0.0
    attendance: float = 0.0
    marking: float = 0.0
    # working figures, shown as hints
    elapsed_working_days: int = 0
    call_target: float = 0.0
    wp_target: float = 0.0
    sheet_scores_given: int = 0


class TrackerMetricsRow(BaseModel):
    """One row of the Monthly Performance / Weekly Activities tables. ``None`` renders blank."""
    label: str
    tg: float = 0.0
    new_sales: float = 0.0
    tb: float = 0.0
    emi: float = 0.0
    hp: Optional[int] = None
    p: Optional[int] = None
    fup: Optional[int] = None
    total_active_lead: Optional[int] = None
    total_calls: int = 0
    wp_calls: int = 0
    wp_text: int = 0
    hold: Optional[int] = None
    cancel: Optional[int] = None
    in_done: int = 0
    out_done: int = 0
    sold_fair: int = 0
    sold_fb: int = 0
    sold_other: int = 0
    sheet_score: Optional[float] = None
    is_future: bool = False


class TrackerPlanRow(BaseModel):
    customer_key: str
    customer_name: str
    customer_phone: Optional[str] = None
    project: Optional[str] = None
    package_name: Optional[str] = None
    unit: Optional[str] = None
    paid: float = 0.0
    unpaid: float = 0.0
    collection_date: Optional[date] = None
    next_date_1: Optional[date] = None
    next_date_2: Optional[date] = None
    in_out_plan: Optional[str] = None
    date_1: Optional[date] = None
    date_2: Optional[date] = None
    is_new_sales: bool = False
    tb_amount: float = 0.0
    emi_amount: float = 0.0
    lead_status: Optional[str] = None
    prob_pct: Optional[int] = None
    expected: float = 0.0
    remarks: Optional[str] = None


class TrackerPlanTotals(BaseModel):
    count: int = 0
    paid: float = 0.0
    unpaid: float = 0.0
    expected: float = 0.0
    tb: float = 0.0
    emi: float = 0.0


class EmployeeTracker(BaseModel):
    header: TrackerHeader
    portfolio: TrackerPortfolio
    scores: TrackerScores
    monthly_rows: List[TrackerMetricsRow]
    weekly_rows: List[TrackerMetricsRow]
    plan_rows: List[TrackerPlanRow]
    plan_totals: TrackerPlanTotals
    # Daily / range view only: totals for the selected period (target scaled to its days)
    period_row: Optional[TrackerMetricsRow] = None


class MonthlyTrackerResponse(BaseModel):
    month: str  # "YYYY-MM"
    month_label: str  # "December 2026"
    as_of: date
    twd: int
    twd_is_default: bool
    # Period shown (whole month unless a Daily / Range view was asked for)
    date_from: Optional[date] = None
    date_to: Optional[date] = None
    is_partial_period: bool = False
    period_days: int = 0
    period_label: str = ""
    trackers: List[EmployeeTracker]


# ── Admin inputs ──────────────────────────────────────────────────────────────

class MonthlyInputValues(BaseModel):
    total_present: Optional[int] = Field(None, ge=0, le=31)
    emi_client: Optional[int] = Field(None, ge=0)
    emi_monthly: Optional[float] = Field(None, ge=0)
    emi_irregular: Optional[int] = Field(None, ge=0)
    emi_irregular_amount: Optional[float] = Field(None, ge=0)
    tb_cl_qnty: Optional[int] = Field(None, ge=0)
    tb_sh_qnty: Optional[int] = Field(None, ge=0)
    tb_sh_price: Optional[float] = Field(None, ge=0)
    tb_sh_col: Optional[float] = Field(None, ge=0)
    irtb_cl_qnty: Optional[int] = Field(None, ge=0)
    irtb_cl_sh_price: Optional[float] = Field(None, ge=0)
    irtb_sh_col: Optional[float] = Field(None, ge=0)
    ctb_cl_qnty: Optional[int] = Field(None, ge=0)
    ctb_cl_sh_price: Optional[float] = Field(None, ge=0)
    ctb_sh_col: Optional[float] = Field(None, ge=0)


class CheckpointInputValues(BaseModel):
    checkpoint_day: int
    label: str = ""
    sheet_score: Optional[float] = Field(None, ge=0, le=10)
    hold: Optional[int] = Field(None, ge=0)
    cancel: Optional[int] = Field(None, ge=0)


class ClientPlanInputValues(BaseModel):
    customer_key: str
    customer_name: str = ""
    paid: float = 0.0
    unpaid: float = 0.0
    collection_date: Optional[date] = None
    project: Optional[str] = Field(None, max_length=150)
    package_name: Optional[str] = Field(None, max_length=150)
    unit: Optional[str] = Field(None, max_length=80)
    in_out_plan: Optional[str] = Field(None, max_length=20)
    date_1: Optional[date] = None
    date_2: Optional[date] = None


class TrackerAutoValues(BaseModel):
    """Auto values shown as placeholders for fields that can be overridden."""
    emi_client: int = 0
    emi_collected: float = 0.0
    tb_cl_qnty: int = 0
    tb_sh_col: float = 0.0


class TrackerInputsResponse(BaseModel):
    month: str
    employee_id: int
    employee_name: str
    twd: int
    twd_is_default: bool
    monthly: MonthlyInputValues
    checkpoints: List[CheckpointInputValues]
    plan_rows: List[ClientPlanInputValues]
    auto: TrackerAutoValues


class TrackerInputsSave(BaseModel):
    month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    employee_id: int
    monthly: MonthlyInputValues
    checkpoints: List[CheckpointInputValues] = Field(default_factory=list)
    plan_rows: List[ClientPlanInputValues] = Field(default_factory=list)


class TwdSave(BaseModel):
    month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    twd: Optional[int] = Field(None, ge=1, le=31)
