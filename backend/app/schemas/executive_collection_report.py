"""Pydantic schemas for Executive Wise Collection Sheet Report.

Mirrors the management Excel sheet "Executive Wise Collection Sheet":
  * Month-to-date sheet (e.g. "08.12.26"): Client, Share, New Mgt Given Target,
    Mgt Given Target, 01-DD Achieved, Achievement %, Dues, Token, Sold Share,
    New Sales, EMI, Total Collection.
  * Expectation sheet (e.g. "5-10"): Expected collection for a date window
    (from commitments), Achieved in that window, Dues (Expected - Achieved).
"""
from __future__ import annotations

from datetime import date
from typing import Optional, List
from pydantic import BaseModel


class ExecutiveCollectionRow(BaseModel):
    sl_no: Optional[int] = None
    employee_id: Optional[int] = None
    name: str
    position: str = ""
    is_manager: bool = False

    # Portfolio counts (manual, from Employees page)
    client: int = 0
    share: int = 0

    # Targets (monthly BDT)
    new_mgt_given_target: float = 0.0  # latest target in effect on report date
    mgt_given_target: float = 0.0      # target in effect at the start of the month

    # Month-to-date sheet
    achieved: float = 0.0              # = New Sales month-to-date
    achievement_pct: float = 0.0       # achieved / mgt_given_target
    dues: float = 0.0                  # mgt_given_target / days_in_month * day - achieved (negative = ahead)
    token: int = 0                     # tokens received (Token-to-Booking customers)
    sold_share: int = 0                # shares sold (New Sales / booking customers)
    new_sales: float = 0.0             # new_sales_collection + tb_collection
    emi: float = 0.0                   # emi_collection
    other_collection: float = 0.0      # other_collection
    total_collection: float = 0.0      # new_sales + emi + other

    # Expectation sheet (date window)
    expected: float = 0.0              # commitments with expected_payment_date in window
    expected_achieved: float = 0.0     # actual collections reported within window
    expected_dues: float = 0.0         # expected - expected_achieved


class COGroup(BaseModel):
    co_id: Optional[int] = None
    co_name: str
    co_designation: str = ""
    rows: List[ExecutiveCollectionRow] = []
    totals: ExecutiveCollectionRow


class TeamGroup(BaseModel):
    team_id: Optional[int] = None
    team_name: str
    director_name: Optional[str] = None
    co_groups: List[COGroup] = []
    totals: ExecutiveCollectionRow


class ExecutiveCollectionReportResponse(BaseModel):
    report_date: date
    date_display: str
    month_display: str
    date_range_label: str
    days_elapsed: int = 0
    days_in_month: int = 30
    expect_from: Optional[date] = None
    expect_to: Optional[date] = None
    expected_label: str = ""
    teams: List[TeamGroup]
    grand_total: ExecutiveCollectionRow
