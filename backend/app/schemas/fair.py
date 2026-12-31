"""Fairs (admin) and bulk fair-lead entry (executives)."""
from __future__ import annotations

from datetime import date, datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

LeadStage = Literal["hp", "p", "fup", "ni", "nr"]
MAX_PHONES = 300


class FairCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    start_date: date
    end_date: date
    place: Optional[str] = Field(None, max_length=200)
    is_active: bool = True

    @model_validator(mode="after")
    def _dates(self) -> "FairCreate":
        if self.end_date < self.start_date:
            raise ValueError("End date cannot be before the start date.")
        return self


class FairUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=150)
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    place: Optional[str] = Field(None, max_length=200)
    is_active: Optional[bool] = None


class FairRead(BaseModel):
    id: int
    name: str
    start_date: date
    end_date: date
    place: Optional[str] = None
    is_active: bool = True
    description: Optional[str] = None
    crm_id: Optional[str] = None  # set = comes from the Sunset CRM (name and dates are edited there)
    crm_removed_at: Optional[datetime] = None  # set = deleted in the CRM; can be deleted here if it has no leads

    model_config = {"from_attributes": True}


class FairStats(BaseModel):
    total: int = 0
    hp: int = 0
    p: int = 0
    fup: int = 0
    ni: int = 0
    nr: int = 0
    onboarded: int = 0
    no_name: int = 0


class FairReportRow(FairRead):
    stats: FairStats = FairStats()
    executives: int = 0  # how many executives added leads from this fair


class FairReport(BaseModel):
    fairs: List[FairReportRow]
    no_fair: FairStats  # fair leads with no fair chosen yet


# ── Bulk entry ────────────────────────────────────────────────────────────────

class PhoneList(BaseModel):
    phones: List[str] = Field(..., min_length=1, max_length=MAX_PHONES)
    employee_id: Optional[int] = None  # admin / sub admin entering for an executive


class ExistingPhone(BaseModel):
    phone: str
    lead_name: str
    owner_name: Optional[str] = None
    mine: bool = False


class PhoneCheckResult(BaseModel):
    new: List[str]  # clean, unique numbers that will be saved
    invalid: List[str]  # not a Bangladesh mobile number
    repeated: List[str]  # typed more than once (kept once)
    existing: List[ExistingPhone]  # already a lead: skipped


class FairLeadsCreate(PhoneList):
    fair_id: Optional[int] = None  # None = "Fair not in list"
    # optional customer name for each number, same order as phones ("" = no name yet)
    names: Optional[List[str]] = Field(None, max_length=MAX_PHONES)


class FairLeadItem(BaseModel):
    id: int
    phone: str
    name: str
    status: str
    fair_id: Optional[int] = None
    fair_name: Optional[str] = None
    lead_date: date


class FairLeadsCreated(BaseModel):
    created: List[FairLeadItem]
    check: PhoneCheckResult


class FairLeadDetail(BaseModel):
    id: int
    name: Optional[str] = Field(None, max_length=200)
    status: Optional[LeadStage] = None


class FairLeadDetails(BaseModel):
    items: List[FairLeadDetail] = Field(..., min_length=1, max_length=MAX_PHONES)


class FairAssign(BaseModel):
    lead_ids: List[int] = Field(..., min_length=1, max_length=MAX_PHONES)
    fair_id: int


class FairLeadsList(BaseModel):
    items: List[FairLeadItem]
    no_name: int
    no_fair: int
