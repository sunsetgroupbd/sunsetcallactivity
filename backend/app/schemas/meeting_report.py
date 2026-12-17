"""Meeting Report (admin): meetings, headcount and purposes per executive over a date range."""
from __future__ import annotations

from datetime import date
from typing import List, Optional

from pydantic import BaseModel


class MeetingTotals(BaseModel):
    meetings: int = 0  # not cancelled
    indoor: int = 0
    outdoor: int = 0
    fair: int = 0
    team: int = 0
    mg: int = 0
    minutes: int = 0
    customers: int = 0  # distinct customers met
    new_customer_meetings: int = 0  # with a not-onboarded customer
    onboarded_meetings: int = 0
    emi: int = 0
    tb: int = 0
    new_share: int = 0
    visit: int = 0  # outdoor visits
    payment_collection: int = 0  # outdoor, onboarded customers
    clients: int = 0  # indoor, including extra clients
    guests: int = 0  # indoor, including extra guests
    extra_clients: int = 0
    extra_guests: int = 0
    cancelled: int = 0
    # per type: time spent, customers new vs onboarded, cancels
    indoor_minutes: int = 0
    outdoor_minutes: int = 0
    team_minutes: int = 0
    mg_minutes: int = 0
    fair_minutes: int = 0
    indoor_new: int = 0
    indoor_onboarded: int = 0
    outdoor_new: int = 0
    outdoor_onboarded: int = 0
    indoor_cancelled: int = 0
    outdoor_cancelled: int = 0


class EmployeeMeetingRow(MeetingTotals):
    employee_id: int
    employee_name: str
    designation: Optional[str] = None


class MeetingDetail(BaseModel):
    id: int
    employee_id: int
    employee_name: str
    visit_date: date
    visit_type: str
    status: str
    title: Optional[str] = None
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_source: Optional[str] = None
    customer_status: Optional[str] = None
    onboarded: Optional[bool] = None
    purpose: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    minutes: int = 0
    clients: Optional[int] = None
    guests: Optional[int] = None
    extra_clients: Optional[int] = None
    extra_guests: Optional[int] = None
    cancel_reason: Optional[str] = None


class MeetingReportResponse(BaseModel):
    date_from: date
    date_to: date
    totals: MeetingTotals
    rows: List[EmployeeMeetingRow]
    meetings: List[MeetingDetail]
    meetings_truncated: bool = False
