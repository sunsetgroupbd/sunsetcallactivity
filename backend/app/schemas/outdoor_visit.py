"""Pydantic schemas for meetings and visits (indoor, outdoor, fair, team, MG)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

Count = Optional[int]
# indoor + onboarded: emi / tb / new_share; outdoor: visit (any customer) or payment_collection (onboarded)
Purpose = Literal["emi", "tb", "new_share", "visit", "payment_collection"]
LeadStage = Literal["hp", "p", "fup", "ni", "nr"]


def _count() -> Count:
    return Field(None, ge=0, le=999)


class OutdoorVisitCreate(BaseModel):
    visit_date: Optional[date] = None
    visit_type: str = Field("client_site", description="indoor, client_site, fair, team or mg")
    title: Optional[str] = None
    departure_time: Optional[str] = None
    return_time: Optional[str] = None
    duration_minutes: Optional[int] = 0
    status: Optional[str] = "completed"
    is_present: Optional[bool] = True
    notes: Optional[str] = None
    employee_id: Optional[int] = None
    lead_id: Optional[int] = None
    purpose: Optional[Purpose] = None
    client_count: Count = _count()
    guest_count: Count = _count()
    extra_client_count: Count = _count()
    extra_guest_count: Count = _count()


class OutdoorVisitUpdate(BaseModel):
    """Edit any part of a meeting; only the fields sent are changed (null clears)."""

    visit_date: Optional[date] = None
    visit_type: Optional[str] = None
    title: Optional[str] = None
    departure_time: Optional[str] = None
    return_time: Optional[str] = None
    notes: Optional[str] = None
    lead_id: Optional[int] = None
    purpose: Optional[Purpose] = None
    client_count: Count = _count()
    guest_count: Count = _count()
    extra_client_count: Count = _count()
    extra_guest_count: Count = _count()
    # Moves the customer's stage after the meeting (does not count as a call)
    lead_status: Optional[LeadStage] = None
    # "cancelled" keeps the meeting on the list but out of the report; "completed" restores it
    status: Optional[Literal["completed", "cancelled"]] = None
    cancel_reason: Optional[str] = Field(None, max_length=100)


class FairStartPayload(BaseModel):
    visit_date: Optional[date] = None
    title: Optional[str] = "Fair Duty"
    departure_time: Optional[str] = None
    notes: Optional[str] = None
    employee_id: Optional[int] = None


class FairReturnPayload(BaseModel):
    log_id: Optional[int] = None
    return_time: Optional[str] = None
    notes: Optional[str] = None


class MeetingStartPayload(BaseModel):
    visit_date: Optional[date] = None
    visit_type: str = Field("indoor", description="'indoor', 'outdoor', 'fair', 'team', or 'mg'")
    title: Optional[str] = None
    departure_time: Optional[str] = None
    notes: Optional[str] = None
    employee_id: Optional[int] = None


class MeetingEndPayload(BaseModel):
    log_id: Optional[int] = None
    return_time: Optional[str] = None
    notes: Optional[str] = None


class OutdoorVisitRead(BaseModel):
    id: int
    report_id: Optional[int] = None
    employee_id: int
    employee_name: Optional[str] = None
    visit_date: date
    visit_type: str
    title: Optional[str] = None
    departure_time: Optional[str] = None
    return_time: Optional[str] = None
    duration_minutes: int = 0
    status: str = "completed"
    is_present: bool = True
    notes: Optional[str] = None
    cancel_reason: Optional[str] = None
    lead_id: Optional[int] = None
    lead_name: Optional[str] = None
    lead_phone: Optional[str] = None
    lead_source: Optional[str] = None
    lead_status: Optional[str] = None
    lead_is_onboarded: Optional[bool] = None
    purpose: Optional[str] = None
    client_count: Optional[int] = None
    guest_count: Optional[int] = None
    extra_client_count: Optional[int] = None
    extra_guest_count: Optional[int] = None
    old_client_count: Optional[int] = None
    new_client_count: Optional[int] = None
    created_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class MeetingCustomer(BaseModel):
    id: int
    name: str
    phone: str
    source: str
    status: str
    is_onboarded: bool = False
    onboarded_at: Optional[datetime] = None
    last_meeting_date: Optional[date] = None


class MeetingCustomersResponse(BaseModel):
    items: List[MeetingCustomer]
    total: int
    # per source: {"hp": n, "p": n, "fup": n, "total": n}; search does not change these
    counts: Dict[str, Dict[str, int]]
