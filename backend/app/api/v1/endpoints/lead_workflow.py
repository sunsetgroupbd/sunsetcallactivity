"""Endpoints for the Lead-wise Calling Workflow."""
from __future__ import annotations

from typing import List, Optional
from datetime import date
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import forbid_sub_admin_delete, get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.lead import (
    DeedRequestCreate,
    LeadCallLogRead,
    LeadCallOutcome,
    LeadCreate,
    LeadRead,
    LeadSummaryResponse,
    LeadUpdate,
    LeadDelegatePayload,
    BulkLeadDelegatePayload,
    BulkRevokeDelegatePayload,
    LeadTransferPayload,
    LeadTransferPreviewResponse,
    LeadTransferResponse,
    LeadTransferLogRead,
    LeadPipelineSummaryResponse,
    LeadOnboardResponse,
    OnboardedLeadsListResponse,
)
from app.schemas.user import UserRead
from app.services.lead_service import LeadService

router = APIRouter(tags=["Lead Workflow"])


@router.get("/onboarded", response_model=OnboardedLeadsListResponse)
async def list_onboarded_leads(
    employee_id: Optional[int] = Query(None, description="Filter by executive (Admin only)"),
    search: Optional[str] = Query(None, description="Search by name or phone"),
    date_from: Optional[date] = Query(None, description="From onboard date (YYYY-MM-DD)"),
    date_to: Optional[date] = Query(None, description="To onboard date (YYYY-MM-DD)"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    List onboarded leads.
    Admins can see all or filter by executive.
    Employees see their own onboarded leads.
    """
    svc = LeadService(db)
    return await svc.list_onboarded_leads(
        current_user=current_user,
        filter_employee_id=employee_id,
        search=search,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        offset=offset,
    )


@router.post("/onboarded/resend-all")
async def resend_all_failed_onboard(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Resend all failed or unsynced onboarded leads to the external portal in bulk.
    Restricted to Admins and Sub-Admins.
    """
    svc = LeadService(db)
    return await svc.resend_all_failed_onboard(current_user)


@router.post("/{lead_id}/onboard", response_model=LeadOnboardResponse)
async def onboard_lead(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Permanently onboard a lead and dispatch lead data to the external web app platform.
    Once onboarded, employees cannot cancel or reverse this action.
    """
    svc = LeadService(db)
    return await svc.onboard_lead(lead_id, current_user)


@router.post("/{lead_id}/resend-onboard", response_model=LeadOnboardResponse)
async def resend_onboard_lead(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Manually resend/retry an onboarded lead's webhook sync to the external portal.
    """
    svc = LeadService(db)
    return await svc.resend_onboard_lead(lead_id, current_user)


@router.post("/{lead_id}/deed-request", response_model=LeadOnboardResponse)
async def request_deed(
    lead_id: int,
    body: Optional[DeedRequestCreate] = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Booking done: send the onboarded customer's deed request to the CR portal (once; a failed send can be retried)."""
    return await LeadService(db).request_deed(lead_id, current_user, body.note if body else None)


@router.get("/summary", response_model=LeadSummaryResponse)
async def get_lead_summary(
    employee_id: Optional[int] = Query(None, description="Filter by employee (Admin only)"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = LeadService(db)
    return await svc.get_summary(current_user, filter_employee_id=employee_id)


@router.get("/pipeline-summary", response_model=LeadPipelineSummaryResponse)
async def get_lead_pipeline_summary(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get full company lead pipeline metrics: HP, P, FUP, unassigned leads,
    and individual employee workload distribution.
    Strictly restricted to Admin and Sub-Admin.
    """
    svc = LeadService(db)
    return await svc.get_pipeline_summary(current_user)



@router.get("/shareable-colleagues", response_model=List[UserRead])
async def get_shareable_colleagues(
    lead_id: Optional[int] = Query(None, description="Optional lead ID being shared"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get list of group/team colleagues that the current user can share leads with.
    Sales executives see active members of their own group (teammates, TL, CO).
    """
    svc = LeadService(db)
    return await svc.get_shareable_colleagues(current_user=current_user, lead_id=lead_id)


@router.get("", response_model=dict)
async def list_leads(
    source: Optional[str] = Query(None, description="fb_lead, fair_lead, cold_lead, reference, personal, or all"),
    status: Optional[str] = Query(None, description="hp, p, fup, ni, nr, or all"),
    search: Optional[str] = Query(None, description="Search by name or phone"),
    employee_id: Optional[int] = Query(None, description="Filter by executive (Admin only)"),
    delegation: Optional[str] = Query(None, description="all, owned_only, delegated_to_me, delegated_by_me"),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = LeadService(db)
    leads, total = await svc.list_leads(
        current_user=current_user,
        source=source,
        status_filter=status,
        search=search,
        filter_employee_id=employee_id,
        delegation_filter=delegation,
        limit=limit,
        offset=offset,
    )
    return {
        "items": [lead.model_dump() for lead in leads],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("", response_model=LeadRead)
async def create_lead(
    data: LeadCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = LeadService(db)
    return await svc.create_lead(data, current_user)


@router.post("/{lead_id}/call-outcome", response_model=LeadRead)
async def record_call_outcome(
    lead_id: int,
    outcome: LeadCallOutcome,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = LeadService(db)
    return await svc.record_call_outcome(lead_id, outcome, current_user)


@router.get("/{lead_id}/call-logs", response_model=List[LeadCallLogRead])
async def get_lead_call_logs(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Retrieve all call logs and customer feedback remarks for a lead."""
    svc = LeadService(db)
    return await svc.get_call_logs(lead_id, current_user)


@router.post("/{lead_id}/delegate", response_model=LeadRead)
async def delegate_lead(
    lead_id: int,
    payload: LeadDelegatePayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Temporarily delegate calling permissions for a lead to another colleague/TL/CO."""
    svc = LeadService(db)
    return await svc.delegate_lead(lead_id, payload.delegated_to_id, payload.notes, current_user)


@router.post("/{lead_id}/revoke-delegation", response_model=LeadRead)
async def revoke_lead_delegation(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Revoke temporary calling delegation, restoring sole management to the owner."""
    svc = LeadService(db)
    return await svc.revoke_delegation(lead_id, current_user)


@router.post("/bulk-delegate", response_model=dict)
async def bulk_delegate_leads(
    payload: BulkLeadDelegatePayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Bulk delegate multiple or all active leads to a colleague during absence/leave."""
    svc = LeadService(db)
    return await svc.bulk_delegate(payload.delegated_to_id, payload.notes, payload.lead_ids, current_user)


@router.post("/bulk-revoke-delegation", response_model=dict)
async def bulk_revoke_lead_delegations(
    payload: BulkRevokeDelegatePayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Bulk revoke delegated leads and return them to the original owner."""
    svc = LeadService(db)
    return await svc.bulk_revoke_delegation(payload.lead_ids, current_user)


@router.delete("/{lead_id}", response_model=dict)
async def delete_lead(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Delete a lead permanently. Admin only."""
    forbid_sub_admin_delete(current_user)
    svc = LeadService(db)
    await svc.delete_lead(lead_id, current_user)
    return {"success": True, "message": "Lead deleted successfully"}


# ─── Lead Transfer & Handover Endpoints (Admin & Sub-Admin Only) ───────────────

@router.get("/transfer-preview", response_model=LeadTransferPreviewResponse)
async def get_transfer_preview(
    from_employee_id: int = Query(..., description="Employee whose leads will be transferred"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get count and status breakdown of an executive's leads before transferring.
    Restricted to Administrators and Sub-Administrators only.
    """
    svc = LeadService(db)
    return await svc.get_transfer_preview(from_employee_id, current_user)


@router.post("/transfer", response_model=LeadTransferResponse)
async def transfer_leads(
    payload: LeadTransferPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Permanently transfer leads from one employee to another (e.g. employee job switch / resignation).
    Restricted to Administrators and Sub-Administrators only.
    """
    svc = LeadService(db)
    return await svc.transfer_leads(payload, current_user)


@router.get("/transfer-history", response_model=List[LeadTransferLogRead])
async def get_transfer_history(
    from_employee_id: Optional[int] = Query(None, description="Filter by source executive"),
    to_employee_id: Optional[int] = Query(None, description="Filter by destination executive"),
    lead_id: Optional[int] = Query(None, description="Filter by lead ID"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Audit history of all lead transfers performed across the company.
    Restricted to Administrators and Sub-Administrators only.
    """
    svc = LeadService(db)
    return await svc.get_transfer_logs(
        current_user=current_user,
        from_employee_id=from_employee_id,
        to_employee_id=to_employee_id,
        lead_id=lead_id,
        limit=limit,
        offset=offset,
    )
