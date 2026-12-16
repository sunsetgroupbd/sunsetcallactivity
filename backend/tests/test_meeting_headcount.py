"""Indoor CX meetings record how many old clients, new clients and guests came."""
from __future__ import annotations

import pytest
from httpx import AsyncClient

from tests.conftest import emp_headers


@pytest.fixture
def no_commit(monkeypatch, db):
    # endpoints commit; keep the test inside its rollback
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_indoor_headcount_start_end_and_quick_log(client: AsyncClient, no_commit, employee_user):
    h = await emp_headers(client, employee_user)

    r = await client.post(
        "/api/v1/meetings/start",
        json={"visit_type": "indoor", "departure_time": "11:00 AM", "old_client_count": 1, "new_client_count": 2},
        headers=h,
    )
    assert r.status_code == 200, r.text
    log = r.json()
    assert (log["old_client_count"], log["new_client_count"], log["guest_count"]) == (1, 2, None)

    # counts can be corrected when the meeting ends; untouched ones stay
    r = await client.post(
        "/api/v1/meetings/end",
        json={"log_id": log["id"], "return_time": "11:45 AM", "guest_count": 3},
        headers=h,
    )
    assert r.status_code == 200, r.text
    assert (r.json()["old_client_count"], r.json()["new_client_count"], r.json()["guest_count"]) == (1, 2, 3)

    # quick log of a past indoor meeting, with no title or counts: all are optional
    r = await client.post("/api/v1/outdoor-logs", json={"visit_type": "indoor", "duration_minutes": 30}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["old_client_count"] is None

    # counts are dropped on non-indoor meetings, and negatives are refused
    r = await client.post(
        "/api/v1/outdoor-logs", json={"visit_type": "team", "duration_minutes": 20, "guest_count": 4}, headers=h
    )
    assert r.status_code == 200 and r.json()["guest_count"] is None
    r = await client.post("/api/v1/outdoor-logs", json={"visit_type": "indoor", "old_client_count": -1}, headers=h)
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_update_counts_during_and_after(client: AsyncClient, no_commit, employee_user, employee_user_2):
    h = await emp_headers(client, employee_user)
    r = await client.post("/api/v1/meetings/start", json={"visit_type": "indoor"}, headers=h)
    log_id = r.json()["id"]

    # tapped in while the meeting runs
    r = await client.put(
        f"/api/v1/outdoor-logs/{log_id}/counts",
        json={"old_client_count": 2, "new_client_count": 0, "guest_count": 1},
        headers=h,
    )
    assert r.status_code == 200, r.text
    assert (r.json()["old_client_count"], r.json()["guest_count"]) == (2, 1)

    # ending without counts keeps what was tapped
    r = await client.post("/api/v1/meetings/end", json={"log_id": log_id}, headers=h)
    assert r.json()["old_client_count"] == 2

    # cleared later: all null
    r = await client.put(f"/api/v1/outdoor-logs/{log_id}/counts", json={}, headers=h)
    assert r.status_code == 200 and r.json()["old_client_count"] is None

    # someone else cannot edit it
    h2 = await emp_headers(client, employee_user_2, "EmpPass456")
    r = await client.put(f"/api/v1/outdoor-logs/{log_id}/counts", json={"guest_count": 1}, headers=h2)
    assert r.status_code == 403

    # not for team meetings
    r = await client.post("/api/v1/outdoor-logs", json={"visit_type": "team", "duration_minutes": 10}, headers=h)
    r = await client.put(f"/api/v1/outdoor-logs/{r.json()['id']}/counts", json={"guest_count": 1}, headers=h)
    assert r.status_code == 400
