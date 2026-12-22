"""TargetsRepository — database access for DailyTargets."""
from __future__ import annotations

from datetime import date
from typing import Optional, Sequence

from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.targets import DailyTargets

# Call targets and sales targets are set separately in Settings.
CALL_FIELDS = (
    "dialed_calls_target",
    "connected_calls_target",
    "outdoor_visit_target",
    "meeting_hours_target",
)
SALES_FIELDS = ("sales_target", "tb_target", "emi_target")
TARGET_KIND_FIELDS = {"call": CALL_FIELDS, "sales": SALES_FIELDS}


class TargetsRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_effective_target(
        self, report_date: date, employee_id: Optional[int] = None
    ) -> Optional[DailyTargets]:
        """
        Return the target in effect on report_date for an employee.

        Call targets and sales targets are set separately, so each group is
        looked up on its own: the employee's latest row (effective_from <=
        report_date) that sets any field of the group, else the latest global
        row that does. The result is a merged, unsaved DailyTargets whose
        effective_from is the sales group's start date (used for carry-forward).
        Returns None when nothing is configured.
        """
        conds = [DailyTargets.effective_from <= report_date]
        if employee_id is not None:
            conds.append(
                or_(DailyTargets.employee_id == employee_id, DailyTargets.employee_id.is_(None))
            )
        else:
            conds.append(DailyTargets.employee_id.is_(None))
        rows = (
            await self.db.execute(
                select(DailyTargets)
                .where(*conds)
                .order_by(DailyTargets.effective_from.desc(), DailyTargets.id.desc())
            )
        ).scalars().all()
        if not rows:
            return None
        own = [r for r in rows if r.employee_id is not None]
        glob = [r for r in rows if r.employee_id is None]

        def pick(fields: tuple[str, ...]) -> Optional[DailyTargets]:
            for group in (own, glob):
                for r in group:
                    if any(getattr(r, f) is not None for f in fields):
                        return r
            return None

        call_row = pick(CALL_FIELDS)
        sales_row = pick(SALES_FIELDS)
        if call_row is None and sales_row is None:
            return None
        if call_row is sales_row:
            return call_row
        base = sales_row or call_row
        merged = DailyTargets(
            id=base.id,
            employee_id=employee_id,
            effective_from=base.effective_from,
        )
        for f in CALL_FIELDS:
            setattr(merged, f, getattr(call_row, f) if call_row else None)
        for f in SALES_FIELDS:
            setattr(merged, f, getattr(sales_row, f) if sales_row else None)
        return merged

    async def list_targets(
        self, employee_id: Optional[int] = None, global_only: bool = False
    ) -> Sequence[DailyTargets]:
        stmt = select(DailyTargets)
        if global_only:
            stmt = stmt.where(DailyTargets.employee_id.is_(None))
        elif employee_id is not None:
            stmt = stmt.where(DailyTargets.employee_id == employee_id)
        result = await self.db.execute(
            stmt.order_by(DailyTargets.effective_from.desc(), DailyTargets.id.desc())
        )
        return result.scalars().all()

    async def get_by_id(self, target_id: int) -> Optional[DailyTargets]:
        result = await self.db.execute(
            select(DailyTargets).where(DailyTargets.id == target_id)
        )
        return result.scalar_one_or_none()

    async def create(self, target: DailyTargets) -> DailyTargets:
        self.db.add(target)
        await self.db.flush()
        await self.db.refresh(target)
        return target

    async def update(self, target: DailyTargets) -> DailyTargets:
        self.db.add(target)
        await self.db.flush()
        await self.db.refresh(target)
        return target

    async def delete(self, target: DailyTargets) -> None:
        await self.db.delete(target)
        await self.db.flush()
