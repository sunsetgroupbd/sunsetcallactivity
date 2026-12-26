"""Main v1 API router — aggregates all endpoint routers."""
from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.endpoints import (
    auth,
    calls,
    dashboard,
    employees,
    meetings,
    reports,
    sales_collections,
    settings,
    reminders,
    notices,
    teams,
    crm,
    lead_workflow,
    monthly_tracker,
    call_logs,
    app_activity,
    fairs,
    crm_assignments,
    meeting_feed,
    lead_exchange,
)

api_router = APIRouter()

api_router.include_router(auth.router)
api_router.include_router(reports.router)
api_router.include_router(calls.router)
api_router.include_router(meetings.router)
api_router.include_router(sales_collections.router)
api_router.include_router(dashboard.router)
api_router.include_router(employees.router)
api_router.include_router(settings.router)
api_router.include_router(reminders.router)
api_router.include_router(notices.router)
api_router.include_router(teams.router)
api_router.include_router(crm.router)
api_router.include_router(lead_workflow.router, prefix="/leads-workflow")
api_router.include_router(monthly_tracker.router)
api_router.include_router(call_logs.router)
api_router.include_router(app_activity.router)
api_router.include_router(fairs.router)
api_router.include_router(crm_assignments.router)
api_router.include_router(meeting_feed.router)
api_router.include_router(lead_exchange.router)
