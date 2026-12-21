"""Settings → targets: the same target for several picked employees at once."""
from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from tests.conftest import admin_headers, emp_headers

DAY = date(2026, 12, 1).isoformat()


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_bulk_targets_one_row_each_and_updates_same_day(
    client: AsyncClient, no_commit, admin_user, employee_user, employee_user_2
):
    ah = await admin_headers(client, admin_user)
    body = {
        "employee_ids": [employee_user.id, employee_user_2.id, employee_user.id],
        "effective_from": DAY,
        "sales_target": 16667,
        "dialed_calls_target": 250,
    }
    r = await client.post("/api/v1/targets/bulk", json=body, headers=ah)
    assert r.status_code == 200, r.text
    rows = r.json()
    assert sorted(t["employee_id"] for t in rows) == sorted([employee_user.id, employee_user_2.id])
    assert all(float(t["sales_target"]) == 16667 and t["dialed_calls_target"] == 250 for t in rows)

    # Same day again: updated, not duplicated
    body.update({"employee_ids": [employee_user.id], "sales_target": 20000})
    r = await client.post("/api/v1/targets/bulk", json=body, headers=ah)
    assert r.status_code == 200
    r = await client.get(f"/api/v1/targets?employee_id={employee_user.id}", headers=ah)
    mine = r.json()
    assert len(mine) == 1 and float(mine[0]["sales_target"]) == 20000


@pytest.mark.asyncio
async def test_bulk_targets_rules(client: AsyncClient, no_commit, admin_user, employee_user):
    ah = await admin_headers(client, admin_user)
    r = await client.post(
        "/api/v1/targets/bulk", json={"employee_ids": [employee_user.id, 99999999], "effective_from": DAY}, headers=ah
    )
    assert r.status_code == 422 and "99999999" in r.text
    # nothing saved when one ID is wrong
    r = await client.get(f"/api/v1/targets?employee_id={employee_user.id}", headers=ah)
    assert r.json() == []

    r = await client.post("/api/v1/targets/bulk", json={"employee_ids": [], "effective_from": DAY}, headers=ah)
    assert r.status_code == 422

    eh = await emp_headers(client, employee_user)
    r = await client.post(
        "/api/v1/targets/bulk", json={"employee_ids": [employee_user.id], "effective_from": DAY}, headers=eh
    )
    assert r.status_code == 403
