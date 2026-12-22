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


@pytest.mark.asyncio
async def test_call_and_sales_targets_are_separate(
    client: AsyncClient, db, no_commit, admin_user, employee_user
):
    from app.repositories.targets_repo import TargetsRepository

    ah = await admin_headers(client, admin_user)
    # Global: calls from Dec 1, sales from Dec 5
    r = await client.post(
        "/api/v1/targets/bulk",
        json={"kind": "call", "effective_from": DAY, "dialed_calls_target": 200, "connected_calls_target": 80},
        headers=ah,
    )
    assert r.status_code == 200, r.text
    assert r.json()[0]["employee_id"] is None
    r = await client.post(
        "/api/v1/targets/bulk",
        json={"kind": "sales", "effective_from": "2026-12-05", "sales_target": 10000, "dialed_calls_target": 999},
        headers=ah,
    )
    assert r.status_code == 200 and r.json()[0]["dialed_calls_target"] is None  # call field ignored

    # Employee gets own sales target only; calls still come from global
    r = await client.post(
        "/api/v1/targets/bulk",
        json={"kind": "sales", "employee_ids": [employee_user.id], "effective_from": "2026-12-10", "sales_target": 50000},
        headers=ah,
    )
    assert r.status_code == 200
    repo = TargetsRepository(db)
    t = await repo.get_effective_target(date(2026, 12, 15), employee_user.id)
    assert float(t.sales_target) == 50000 and t.dialed_calls_target == 200 and t.connected_calls_target == 80
    assert t.effective_from == date(2026, 12, 10)
    t = await repo.get_effective_target(date(2026, 12, 3), employee_user.id)
    assert t.sales_target is None and t.dialed_calls_target == 200

    # Same date, other kind: kept on the same row, sales untouched
    r = await client.post(
        "/api/v1/targets/bulk",
        json={"kind": "call", "employee_ids": [employee_user.id], "effective_from": "2026-12-10", "dialed_calls_target": 300},
        headers=ah,
    )
    row = r.json()[0]
    assert float(row["sales_target"]) == 50000 and row["dialed_calls_target"] == 300

    # Delete only the call part: row stays with sales
    r = await client.delete(f"/api/v1/targets/{row['id']}?kind=call", headers=ah)
    assert r.status_code == 204
    mine = (await client.get(f"/api/v1/targets?employee_id={employee_user.id}", headers=ah)).json()
    assert len(mine) == 1 and mine[0]["dialed_calls_target"] is None and float(mine[0]["sales_target"]) == 50000

    # Move the sales part to a new date via edit
    r = await client.put(
        f"/api/v1/targets/{row['id']}?kind=sales",
        json={"effective_from": "2026-12-12", "sales_target": 40000},
        headers=ah,
    )
    assert r.status_code == 200, r.text
    mine = (await client.get(f"/api/v1/targets?employee_id={employee_user.id}", headers=ah)).json()
    assert len(mine) == 1 and mine[0]["effective_from"] == "2026-12-12" and float(mine[0]["sales_target"]) == 40000

    # Delete the sales part: row is gone
    r = await client.delete(f"/api/v1/targets/{mine[0]['id']}?kind=sales", headers=ah)
    assert r.status_code == 204
    assert (await client.get(f"/api/v1/targets?employee_id={employee_user.id}", headers=ah)).json() == []
