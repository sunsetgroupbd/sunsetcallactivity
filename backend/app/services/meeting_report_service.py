"""Meeting Report: totals per executive and a meeting-by-meeting list, from outdoor_visit_logs."""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from typing import Dict, Optional, Set

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lead import Lead
from app.models.outdoor_visit import OutdoorVisitLog
from app.models.user import User
from app.schemas.meeting_report import EmployeeMeetingRow, MeetingDetail, MeetingReportResponse, MeetingTotals

MAX_DETAIL = 3000
TYPE_FIELD = {"indoor": "indoor", "client_site": "outdoor", "outdoor": "outdoor", "fair": "fair", "team": "team", "mg": "mg"}


def _inc(t: MeetingTotals, name: str, by: int = 1) -> None:
    setattr(t, name, getattr(t, name) + by)


def _add(t: MeetingTotals, log: OutdoorVisitLog, lead_onboarded: Optional[bool]) -> None:
    field = TYPE_FIELD.get(log.visit_type)
    if log.status == "cancelled":
        t.cancelled += 1
        if field in ("indoor", "outdoor"):
            _inc(t, f"{field}_cancelled")
        return
    t.meetings += 1
    minutes = log.duration_minutes or 0
    t.minutes += minutes
    if field:
        _inc(t, field)
        _inc(t, f"{field}_minutes", minutes)
    if log.lead_id:
        if lead_onboarded:
            t.onboarded_meetings += 1
        else:
            t.new_customer_meetings += 1
        if field in ("indoor", "outdoor"):
            _inc(t, f"{field}_onboarded" if lead_onboarded else f"{field}_new")
    if log.purpose in ("emi", "tb", "new_share", "visit", "payment_collection"):
        setattr(t, log.purpose, getattr(t, log.purpose) + 1)
    if log.visit_type == "indoor":
        clients = log.client_count
        if clients is None:
            clients = (log.old_client_count or 0) + (log.new_client_count or 0)
        xc, xg = log.extra_client_count or 0, log.extra_guest_count or 0
        t.clients += clients + xc
        t.guests += (log.guest_count or 0) + xg
        t.extra_clients += xc
        t.extra_guests += xg


class MeetingReportService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def report(self, date_from: date, date_to: date, employee_id: Optional[int] = None) -> MeetingReportResponse:
        stmt = (
            select(
                OutdoorVisitLog, User.full_name, User.designation,
                Lead.name, Lead.phone, Lead.source, Lead.status, Lead.is_onboarded,
            )
            .join(User, User.id == OutdoorVisitLog.employee_id)
            .outerjoin(Lead, Lead.id == OutdoorVisitLog.lead_id)
            .where(OutdoorVisitLog.visit_date >= date_from, OutdoorVisitLog.visit_date <= date_to)
            .order_by(OutdoorVisitLog.visit_date.desc(), OutdoorVisitLog.employee_id, OutdoorVisitLog.id)
        )
        if employee_id:
            stmt = stmt.where(OutdoorVisitLog.employee_id == employee_id)
        result = (await self.db.execute(stmt)).all()

        totals = MeetingTotals()
        rows: Dict[int, EmployeeMeetingRow] = {}
        customers: Dict[int, Set[int]] = defaultdict(set)
        all_customers: Set[int] = set()
        details = []
        for log, name, designation, c_name, c_phone, c_source, c_status, c_onboarded in result:
            onboarded = bool(c_onboarded) if log.lead_id else None
            row = rows.get(log.employee_id)
            if row is None:
                row = rows[log.employee_id] = EmployeeMeetingRow(
                    employee_id=log.employee_id, employee_name=name, designation=designation
                )
            _add(row, log, onboarded)
            _add(totals, log, onboarded)
            if log.lead_id and log.status != "cancelled":
                customers[log.employee_id].add(log.lead_id)
                all_customers.add(log.lead_id)
            if len(details) < MAX_DETAIL:
                details.append(
                    MeetingDetail(
                        id=log.id,
                        employee_id=log.employee_id,
                        employee_name=name,
                        visit_date=log.visit_date,
                        visit_type=log.visit_type,
                        status=log.status,
                        title=log.title,
                        customer_name=c_name,
                        customer_phone=c_phone,
                        customer_source=c_source,
                        customer_status=c_status,
                        onboarded=onboarded,
                        purpose=log.purpose,
                        start=log.departure_time,
                        end=log.return_time,
                        minutes=log.duration_minutes or 0,
                        clients=log.client_count,
                        guests=log.guest_count,
                        extra_clients=log.extra_client_count,
                        extra_guests=log.extra_guest_count,
                        cancel_reason=log.cancel_reason,
                    )
                )
        for emp_id, row in rows.items():
            row.customers = len(customers[emp_id])
        totals.customers = len(all_customers)

        ordered = sorted(rows.values(), key=lambda r: (-r.meetings, r.employee_name.lower()))
        return MeetingReportResponse(
            date_from=date_from,
            date_to=date_to,
            totals=totals,
            rows=ordered,
            meetings=details,
            meetings_truncated=len(result) > MAX_DETAIL,
        )
