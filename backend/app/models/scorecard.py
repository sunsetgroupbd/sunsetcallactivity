"""Admin-entered inputs for the Monthly Tracker (scorecard) report.

Everything the system can derive from employee entries is computed automatically
by MonthlyTrackerService. These tables only hold the values that are not (yet)
captured anywhere else, entered by Admin / Sub-Admin on the Tracker Inputs page.
"""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import Date, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class ScorecardMonthlyInput(Base):
    """Per-employee, per-month manual values (attendance, EMI portfolio, TB/IRTB/CTB)."""

    __tablename__ = "scorecard_monthly_inputs"
    __table_args__ = (UniqueConstraint("employee_id", "month", name="uq_scorecard_monthly_emp_month"),)

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    employee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)  # "YYYY-MM"

    total_present: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # EMI portfolio (no installment register in the system yet)
    emi_client: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    emi_monthly: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)
    emi_irregular: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    emi_irregular_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)

    # Token to Booking (blank client qty / collection fall back to auto values)
    tb_cl_qnty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    tb_sh_qnty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    tb_sh_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)
    tb_sh_col: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)

    # Irregular Token to Booking
    irtb_cl_qnty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    irtb_cl_sh_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)
    irtb_sh_col: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)

    # Cancel Token to Booking
    ctb_cl_qnty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    ctb_cl_sh_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)
    ctb_sh_col: Mapped[Optional[Decimal]] = mapped_column(Numeric(15, 2), nullable=True)

    updated_by_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", onupdate="CASCADE"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ScorecardCheckpointInput(Base):
    """Per-checkpoint manual values: Sheet Score (0-10), Hold, Cancel (cumulative till that day)."""

    __tablename__ = "scorecard_checkpoint_inputs"
    __table_args__ = (
        UniqueConstraint("employee_id", "month", "checkpoint_day", name="uq_scorecard_checkpoint"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    employee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)
    checkpoint_day: Mapped[int] = mapped_column(Integer, nullable=False)  # 5, 10, 15, 20, 25, 31 (= month end)
    sheet_score: Mapped[Optional[Decimal]] = mapped_column(Numeric(4, 1), nullable=True)
    hold: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cancel: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ScorecardClientPlanInput(Base):
    """Extra details for a client row in the Monthly Probable Collection Plan."""

    __tablename__ = "scorecard_client_plan_inputs"
    __table_args__ = (
        UniqueConstraint("employee_id", "month", "customer_key", name="uq_scorecard_client_plan"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    employee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, index=True
    )
    month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)
    customer_key: Mapped[str] = mapped_column(String(120), nullable=False)  # "p:<phone>" / "n:<name>"
    project: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    package_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    unit: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    in_out_plan: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)  # Indoor / Outdoor
    date_1: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    date_2: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
