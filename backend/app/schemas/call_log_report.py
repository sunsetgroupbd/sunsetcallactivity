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


class CallLogListResponse(BaseModel):
    date_from: date
    date_to: date
    summary: CallLogSummary
    items: List[CallLogItem]
    truncated: bool = False
