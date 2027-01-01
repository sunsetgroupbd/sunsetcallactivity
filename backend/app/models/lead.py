"""Lead and LeadCallLog models — lead-wise calling workflow."""
from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING, List, Optional

if TYPE_CHECKING:
    from app.models.fair import Fair
    from app.models.user import User

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base


class Lead(Base):
    """
    Individual lead tracked per executive.
    Sources:
        - fb_lead (FB Lead)
        - fair_lead (Fair Lead)
        - cold_lead (Cold Lead)
        - reference (Reference)
        - personal (Personal)
        - new_assignment (New Assignment, pulled from the Sunset CRM)
    Statuses:
        - new (New Assignment, not called yet)
        - hp (High Potential)
        - p (Potential)
        - fup (Follow Up)
        - ni (Not Interested)
        - nr (Not Reached)
    """

    __tablename__ = "leads"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    phone: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(50), nullable=False, default="cold_lead", index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="fup", index=True)

    # Ownership
    assigned_to_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    created_by_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True, index=True
    )

    # Temporary Absence Coverage / Delegation
    delegated_to_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True, index=True
    )
    delegated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    delegation_notes: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Lead Onboarding status & audit
    is_onboarded: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    onboarded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    onboarded_by_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True, index=True
    )
    onboard_response: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Deed request: booking done, the executive asks the CR portal for the deed (sent like onboarding)
    deed_requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    deed_requested_by_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True
    )
    deed_request_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    deed_request_response: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Automatically recorded lead creation date (Dhaka timezone)
    lead_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)

    last_called_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    total_calls_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Fair leads: the fair they were collected at (admin sets fairs up; None = fair not chosen yet)
    fair_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("fairs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # New Assignment leads pulled from the Sunset CRM (source "new_assignment")
    crm_lead_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, unique=True, index=True)
    crm_lead_code: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    crm_source: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    crm_project: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    crm_area: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    # All assigned leads sync: the CRM's SR Job ID when last seen (a change = moved in the CRM),
    # and hidden because the CRM deleted / junked / unassigned it (shown again if it comes back)
    crm_sr_job_id: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    crm_hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0", nullable=False)

    # Lead Exchange (New Assignment leads not dialed in time move to someone else)
    exchange_first_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    exchange_assigned_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    exchange_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    # NI Exchange: when the holder marked it NI (24 hours later it moves on)
    ni_marked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    # Junk: NI from 5 different employees; then given to new joiners
    junk_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    junk_given_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    assigned_to: Mapped[User] = relationship(
        "User", foreign_keys=[assigned_to_id], lazy="selectin"
    )
    created_by: Mapped[Optional[User]] = relationship(
        "User", foreign_keys=[created_by_id], lazy="selectin"
    )
    delegated_to: Mapped[Optional[User]] = relationship(
        "User", foreign_keys=[delegated_to_id], lazy="selectin"
    )
    onboarded_by: Mapped[Optional[User]] = relationship(
        "User", foreign_keys=[onboarded_by_id], lazy="selectin"
    )
    deed_requested_by: Mapped[Optional[User]] = relationship(
        "User", foreign_keys=[deed_requested_by_id], lazy="selectin"
    )
    fair: Mapped[Optional[Fair]] = relationship("Fair", lazy="joined")
    call_logs: Mapped[List[LeadCallLog]] = relationship(
        "LeadCallLog",
        back_populates="lead",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="desc(LeadCallLog.called_at)",
    )

    def __repr__(self) -> str:
        return f"<Lead id={self.id} name={self.name!r} source={self.source} status={self.status}>"


class LeadCallLog(Base):
    """
    Audit log of every call made to a lead, tracking status transitions and notes.
    """

    __tablename__ = "lead_call_logs"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    lead_id: Mapped[int] = mapped_column(
        ForeignKey("leads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    caller_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )

    from_status: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    to_status: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    called_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
    call_duration_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    lead: Mapped[Lead] = relationship("Lead", back_populates="call_logs")
    caller: Mapped[User] = relationship("User", foreign_keys=[caller_id], lazy="selectin")

    def __repr__(self) -> str:
        return f"<LeadCallLog id={self.id} lead_id={self.lead_id} to_status={self.to_status}>"


class LeadTransferLog(Base):
    """
    Audit log of permanent lead ownership transfers (e.g. employee job switch, resignation, or reallocation).
    Restricted to Administrators and Sub-Administrators only.
    """

    __tablename__ = "lead_transfer_logs"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    lead_id: Mapped[int] = mapped_column(
        ForeignKey("leads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    from_employee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    to_employee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    transferred_by_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )

    lead_status_at_transfer: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    transferred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    # Relationships
    lead: Mapped[Lead] = relationship("Lead", backref="transfer_logs", lazy="selectin")
    from_employee: Mapped[User] = relationship("User", foreign_keys=[from_employee_id], lazy="selectin")
    to_employee: Mapped[User] = relationship("User", foreign_keys=[to_employee_id], lazy="selectin")
    transferred_by: Mapped[User] = relationship("User", foreign_keys=[transferred_by_id], lazy="selectin")

    def __repr__(self) -> str:
        return (
            f"<LeadTransferLog id={self.id} lead_id={self.lead_id} "
            f"from={self.from_employee_id} to={self.to_employee_id} by={self.transferred_by_id}>"
        )


class LeadExchange(Base):
    """Lead Exchange history: a lead moved to someone else by the system (or an admin, for junk).

    kind: "team" (not dialed in time: 14 h, then 24 h; same team), "company" (after a week, anyone),
    "ni" (NI for 24 h with the holder, to someone new: team first, then company), "junk" (junk lead given to a
    new joiner automatically), "junk_admin" (by an admin).
    """

    __tablename__ = "lead_exchanges"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    lead_id: Mapped[int] = mapped_column(ForeignKey("leads.id", ondelete="CASCADE"), nullable=False, index=True)
    from_employee_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True, index=True
    )
    to_employee_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    by_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
