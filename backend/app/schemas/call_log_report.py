"""Admin call-log page: every dialed call with its recorded duration."""
from __future__ import annotations

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel


class CallLogItem(BaseModel):
    id: int
    called_at: datetime
    caller_id: int
    caller_name: str
    lead_id: int
    lead_name: str
    lead_phone: str
    from_status: Optional[str] = None
    to_status: str
    call_duration_seconds: Optional[int] = None
    notes: Optional[str] = None


class CallLogSummary(BaseModel):
    calls: int = 0
    total_seconds: int = 0
    avg_seconds: int = 0
    connected: int = 0  # calls that ended in any stage but NR
    nr: int = 0


class CallLogEmployeeSummary(BaseModel):
    """One caller's calls in the period (same filters as the list, every matching call counted)."""

    employee_id: int
    employee_name: str
    dials: int = 0
    connected: int = 0
    nr: int = 0
    hp: int = 0
    p: int = 0
    fup: int = 0
    ni: int = 0
    talk_seconds: int = 0


class CallLogListResponse(BaseModel):
    date_from: date
    date_to: date
    summary: CallLogSummary
    by_employee: List[CallLogEmployeeSummary] = []
    items: List[CallLogItem]
    truncated: bool = False
