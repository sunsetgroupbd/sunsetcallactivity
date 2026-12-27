"""Sales and collection endpoints."""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import forbid_sub_admin_delete, get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.sales_collection import (
    CommitmentPipelineResponse,
    LeadPaymentsRead,
    QuickEntryCreate,
    QuickEntryResult,
    SalesCollectionEntryCreate,
    SalesCollectionEntryRead,
    SalesCollectionEntryUpdate,
    SalesCollectionListRead,
)
from app.services.sales_service import SalesService

router = APIRouter(tags=["Sales & Collection"])


@router.get(
    "/sales-collections/commitments/pipeline",
    response_model=CommitmentPipelineResponse,
)
async def get_commitments_pipeline(
    employee_id: Optional[int] = Query(None, description="Filter by employee (Admin only)"),
    date_from: Optional[date] = Query(None, description="Filter promised dates from"),
    date_to: Optional[date] = Query(None, description="Filter promised dates to"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Retrieve commitments pipeline with future promised dates, reschedule counts, and history."""
    svc = SalesService(db)
    return await svc.get_commitments_pipeline(
        current_user=current_user,
        employee_id=employee_id,
        date_from=date_from,
        date_to=date_to,
    )


@router.post("/sales-collections/quick", response_model=QuickEntryResult, status_code=201)
async def quick_sales_entry(
    data: QuickEntryCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Sales / collection for one customer: EMI for an onboarded customer, New Sale / TB
    for one not onboarded, or a typed customer. Goes into that day's report."""
    return await SalesService(db).quick_create(data, current_user)


@router.get("/sales-collections/lead/{lead_id}", response_model=LeadPaymentsRead)
async def lead_payments(
    lead_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """A customer's latest payments and commitments."""
    return await SalesService(db).lead_payments(lead_id, current_user)


@router.get(
    "/reports/{report_id}/sales-collections",
    response_model=SalesCollectionListRead,
)
async def get_sales_collections(
    report_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = SalesService(db)
    entries = await svc.get_entries(report_id, current_user)
    return SalesCollectionListRead(report_id=report_id, entries=list(entries))


@router.post(
    "/reports/{report_id}/sales-collections",
    response_model=SalesCollectionEntryRead,
    status_code=201,
)
async def create_sales_collection(
    report_id: int,
    data: SalesCollectionEntryCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = SalesService(db)
    return await svc.create_entry(report_id, data, current_user)


@router.put(
    "/sales-collections/{entry_id}",
    response_model=SalesCollectionEntryRead,
)
@router.put(
    "/reports/{report_id}/sales-collections/{entry_id}",
    response_model=SalesCollectionEntryRead,
)
async def update_sales_collection(
    entry_id: int,
    data: SalesCollectionEntryUpdate,
    report_id: int | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = SalesService(db)
    return await svc.update_entry(entry_id, data, current_user)


@router.delete("/sales-collections/{entry_id}", status_code=204)
@router.delete("/reports/{report_id}/sales-collections/{entry_id}", status_code=204)
async def delete_sales_collection(
    entry_id: int,
    report_id: int | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    forbid_sub_admin_delete(current_user)
    svc = SalesService(db)
    await svc.delete_entry(entry_id, current_user)
