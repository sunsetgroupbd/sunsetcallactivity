"""Request / response shapes for the Sunset Android app upload and the App Call Report."""
from __future__ import annotations

from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

MAX_CALLS_PER_SYNC = 500
MAX_DAYS_PER_SYNC = 14
MAX_APPS_PER_DAY = 300
MAX_INTERVALS_PER_APP = 500

CallType = Literal["outgoing", "incoming", "missed", "rejected"]


# ── App → backend ────────────────────────────────────────────────────────────

class AppPermissions(BaseModel):
    call_log: Optional[bool] = None
    usage_access: Optional[bool] = None


class AppDeviceInfo(BaseModel):
    device_id: str = Field(..., min_length=8, max_length=64, description="App-generated id, stable per install")
    sim_number: str = Field(..., min_length=7, max_length=32, description="Company SIM number of this phone")
    app_version: Optional[str] = Field(None, max_length=32)
    device_model: Optional[str] = Field(None, max_length=100)
    permissions: Optional[AppPermissions] = None


class AppCallIn(BaseModel):
    client_id: str = Field(..., min_length=1, max_length=64, description="Stable id of this call on the phone")
    number: str = Field("", max_length=32)
    type: str = Field(..., max_length=16)
    started_at: datetime
    duration_sec: int = Field(0, ge=0)


class AppCallSyncRequest(AppDeviceInfo):
    calls: List[AppCallIn] = Field(..., max_length=MAX_CALLS_PER_SYNC)


class AppUsageApp(BaseModel):
    package: str = Field(..., min_length=1, max_length=200)
    name: str = Field("", max_length=100)
    foreground_sec: int = Field(..., ge=0, le=86400)
    last_used_at: Optional[datetime] = None
    intervals: Optional[List[List[datetime]]] = Field(None, max_length=MAX_INTERVALS_PER_APP)


class AppUsageDay(BaseModel):
    date: date
    apps: List[AppUsageApp] = Field(..., max_length=MAX_APPS_PER_DAY)


class AppUsageSyncRequest(AppDeviceInfo):
    days: List[AppUsageDay] = Field(..., max_length=MAX_DAYS_PER_SYNC)


class RecordResult(BaseModel):
    client_id: str
    status: Literal["accepted", "duplicate", "rejected"]
    reason: Optional[str] = None


class AppCallSyncResponse(BaseModel):
    received: int
    accepted: int
    duplicate: int
    rejected: int
    results: List[RecordResult]
    employee_name: Optional[str] = None


class AppUsageSyncResponse(BaseModel):
    days: int
    apps_saved: int
    rejected: List[str] = []
    employee_name: Optional[str] = None


class AppPingResponse(BaseModel):
    ok: bool = True
    matched: bool
    employee_id: Optional[int] = None
    employee_name: Optional[str] = None
    server_time: datetime
    last_call_sync_at: Optional[datetime] = None
    last_usage_sync_at: Optional[datetime] = None


# ── Report (Admin / Sub-Admin) ───────────────────────────────────────────────

class CallTotals(BaseModel):
    outgoing: int = 0
    connected: int = 0  # outgoing with duration > 0
    incoming: int = 0
    missed: int = 0
    rejected: int = 0
    talk_sec: int = 0  # outgoing + incoming duration


class UsageTotals(BaseModel):
    total_sec: int = 0
    by_group: Dict[str, int] = {}  # YouTube, Facebook, Messenger, WhatsApp, TikTok, Other
    office_sec: Optional[int] = None  # None = phone sent only daily totals
    outside_sec: Optional[int] = None


class DeviceStatus(BaseModel):
    device_id: str
    device_model: Optional[str] = None
    app_version: Optional[str] = None
    perm_call_log: Optional[bool] = None
    perm_usage_access: Optional[bool] = None
    last_seen_at: Optional[datetime] = None
    last_call_sync_at: Optional[datetime] = None
    last_usage_sync_at: Optional[datetime] = None


class EmployeeAppRow(BaseModel):
    employee_id: Optional[int] = None
    employee_name: str
    sim_number: str
    calls: CallTotals
    usage: UsageTotals
    devices: List[DeviceStatus] = []
    last_seen_at: Optional[datetime] = None


class AppReportResponse(BaseModel):
    date_from: date
    date_to: date
    groups: List[str]
    rows: List[EmployeeAppRow]
    unmatched: List[EmployeeAppRow] = []
    no_app: List[str] = []  # active staff with no data from the app yet
    office_only: bool = False  # calls counted only inside office hours
    office_hours: str


class AppCallItem(BaseModel):
    started_at: datetime
    phone_number: str
    call_type: str
    duration_sec: int
    sim_number: str


class AppCallListResponse(BaseModel):
    items: List[AppCallItem]
    truncated: bool = False


class AppUsageItem(BaseModel):
    package: str
    app_name: str
    group: str
    total_sec: int
    office_sec: Optional[int] = None
    outside_sec: Optional[int] = None
    last_used_at: Optional[datetime] = None


class AppUsageListResponse(BaseModel):
    items: List[AppUsageItem]
