"""Settings and targets endpoints."""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import get_current_user, require_admin, require_delete_admin
from app.db.session import get_db
from app.models.targets import DailyTargets
from app.models.user import User
from app.repositories.settings_repo import SettingsRepository
from app.repositories.targets_repo import (
    CALL_FIELDS,
    SALES_FIELDS,
    TARGET_KIND_FIELDS,
    TargetsRepository,
)
from app.schemas.targets import TargetKind, TargetsBulkCreate, TargetsCreate, TargetsRead, TargetsUpdate
from app.schemas.settings import AllSettings, NamespaceSettings, SettingRead, SettingUpsert
from fastapi import HTTPException

router = APIRouter(tags=["Settings & Targets"])

# ─── App Settings ─────────────────────────────────────────────────────────────


@router.get("/settings", response_model=AllSettings)
async def get_all_settings(
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = SettingsRepository(db)
    all_settings = await repo.get_all()
    namespaces: dict = {}
    for s in all_settings:
        namespaces.setdefault(s.namespace, {})[s.key] = s.value
    return AllSettings(namespaces=namespaces)


@router.get("/settings/system", response_model=list[SettingRead])
async def get_system_settings(
    namespace: Optional[str] = Query(None),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = SettingsRepository(db)
    if namespace:
        items = await repo.get_namespace(namespace)
    else:
        items = await repo.get_all()
    return list(items)


@router.get("/settings/{namespace}", response_model=NamespaceSettings)
async def get_namespace_settings(
    namespace: str,
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = SettingsRepository(db)
    items = await repo.get_namespace(namespace)
    return NamespaceSettings(namespace=namespace, settings={s.key: s.value for s in items})


@router.put("/settings", response_model=SettingRead)
@router.put("/settings/system", response_model=SettingRead)
async def upsert_setting(
    data: SettingUpsert,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = SettingsRepository(db)
    setting = await repo.upsert(data.namespace, data.key, data.value, data.description)
    return setting


@router.delete("/settings/{namespace}/{key}", status_code=204)
async def delete_setting(
    namespace: str,
    key: str,
    _: User = Depends(require_delete_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = SettingsRepository(db)
    deleted = await repo.delete(namespace, key)
    if not deleted:
        raise HTTPException(status_code=404, detail="Setting not found")


# ─── Targets ──────────────────────────────────────────────────────────────────


@router.get("/targets", response_model=list[TargetsRead])
async def list_targets(
    employee_id: Optional[int] = Query(None),
    global_only: bool = Query(False),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = TargetsRepository(db)
    return list(await repo.list_targets(employee_id=employee_id, global_only=global_only))


@router.post("/targets", response_model=TargetsRead, status_code=201)
async def create_targets(
    data: TargetsCreate,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    from app.models.targets import DailyTargets
    repo = TargetsRepository(db)
    target = DailyTargets(**data.model_dump())
    return await repo.create(target)


def _kind_fields(kind: Optional[str]) -> tuple[str, ...]:
    return TARGET_KIND_FIELDS[kind] if kind else CALL_FIELDS + SALES_FIELDS


def _is_empty(row: DailyTargets) -> bool:
    return all(getattr(row, f) is None for f in CALL_FIELDS + SALES_FIELDS)


async def _upsert_targets(
    db: AsyncSession,
    employee_ids: list[Optional[int]],
    effective_from,
    values: dict,
) -> list[DailyTargets]:
    """Set `values` on each employee's row starting `effective_from` (None =
    global), creating the row if missing. Fields not in `values` are kept."""
    real_ids = [i for i in employee_ids if i is not None]
    conds = []
    if real_ids:
        conds.append(DailyTargets.employee_id.in_(real_ids))
    if None in employee_ids:
        conds.append(DailyTargets.employee_id.is_(None))
    existing: dict[Optional[int], DailyTargets] = {}
    for t in (
        await db.execute(
            select(DailyTargets)
            .where(or_(*conds), DailyTargets.effective_from == effective_from)
            .order_by(DailyTargets.id.desc())
        )
    ).scalars().all():
        existing.setdefault(t.employee_id, t)
    saved: list[DailyTargets] = []
    for emp_id in employee_ids:
        row = existing.get(emp_id)
        if row is None:
            row = DailyTargets(employee_id=emp_id, effective_from=effective_from)
            db.add(row)
        for field, value in values.items():
            setattr(row, field, value)
        saved.append(row)
    return saved


@router.post("/targets/bulk", response_model=list[TargetsRead])
async def create_targets_bulk(
    data: TargetsBulkCreate,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Give the picked employees (or the global default) the same target from
    one date. A row that already starts that date is updated, not duplicated.
    With `kind`, only call or only sales fields are written. All or nothing."""
    if data.employee_ids is None:
        ids: list[Optional[int]] = [None]
    else:
        ids = sorted(set(data.employee_ids))
        found = set((await db.execute(select(User.id).where(User.id.in_(ids)))).scalars().all())
        missing = [i for i in ids if i not in found]
        if missing:
            raise HTTPException(status_code=422, detail=f"Employee not found: {', '.join(map(str, missing))}")

    fields = _kind_fields(data.kind)
    values = {f: getattr(data, f) for f in fields}
    saved = await _upsert_targets(db, ids, data.effective_from, values)
    await db.commit()
    for row in saved:
        await db.refresh(row)
    return saved


@router.put("/targets/{target_id}", response_model=TargetsRead)
async def update_targets(
    target_id: int,
    data: TargetsUpdate,
    kind: Optional[TargetKind] = Query(None),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Edit a target. With `kind`, only that group's fields change; moving the
    date of a row that also holds the other group moves just this group."""
    repo = TargetsRepository(db)
    target = await repo.get_by_id(target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target not found")
    changes = data.model_dump(exclude_unset=True)
    changes.pop("employee_id", None)
    if kind is None:
        for field, value in changes.items():
            setattr(target, field, value)
        return await repo.update(target)

    fields = TARGET_KIND_FIELDS[kind]
    new_date = changes.get("effective_from") or target.effective_from
    values = {f: changes.get(f, getattr(target, f)) for f in fields}
    if new_date == target.effective_from:
        for field, value in values.items():
            setattr(target, field, value)
        await db.commit()
        await db.refresh(target)
        return target
    # Date moved: take this group off the old row, put it on the new date's row.
    for f in fields:
        setattr(target, f, None)
    if _is_empty(target):
        await db.delete(target)
    (row,) = await _upsert_targets(db, [target.employee_id], new_date, values)
    await db.commit()
    await db.refresh(row)
    return row


@router.delete("/targets/{target_id}", status_code=204)
async def delete_targets(
    target_id: int,
    kind: Optional[TargetKind] = Query(None),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Delete a target. With `kind`, only that group's fields are cleared and
    the row is removed only when nothing is left on it."""
    repo = TargetsRepository(db)
    target = await repo.get_by_id(target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target not found")
    if kind is not None:
        for f in TARGET_KIND_FIELDS[kind]:
            setattr(target, f, None)
        if not _is_empty(target):
            await db.commit()
            return
    await repo.delete(target)
