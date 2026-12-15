"""Data sent by the Sunset Android app (company phones): calls and app usage.

Rows are keyed by the SIM number the app reports, not by employee. The employee is
resolved at report time by matching that number to `users.phone`, so fixing an
employee's phone number later also re-attributes their earlier data.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import JSON, Boolean, Date, DateTime, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class AppDevice(Base):
    """One installed copy of the app (app-generated id), with its latest status."""

    __tablename__ = "app_devices"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    device_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    sim_number: Mapped[str] = mapped_column(String(16), nullable=False, index=True)  # normalized, last 10 digits
    sim_number_raw: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    app_version: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    device_model: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    perm_call_log: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    perm_usage_access: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_call_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_usage_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class AppCallRecord(Base):
    """One call from the phone's call log."""

    __tablename__ = "app_call_records"
    __table_args__ = (UniqueConstraint("device_id", "client_id", name="uq_app_call_device_client"),)

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    device_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(String(64), nullable=False)
    sim_number: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    phone_number: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    call_type: Mapped[str] = mapped_column(String(16), nullable=False)  # outgoing|incoming|missed|rejected
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    duration_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class AppUsageDaily(Base):
    """Foreground time of one app on one Dhaka day (latest value from the phone wins)."""

    __tablename__ = "app_usage_daily"
    __table_args__ = (
        UniqueConstraint("device_id", "usage_date", "package", name="uq_app_usage_device_day_pkg"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    device_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    sim_number: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    usage_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    package: Mapped[str] = mapped_column(String(200), nullable=False)
    app_name: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    foreground_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    # [[start_iso, end_iso], ...] when the phone sends them; None = only a daily total
    intervals: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
