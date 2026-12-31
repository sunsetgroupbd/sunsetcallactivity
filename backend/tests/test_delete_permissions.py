"""Sub admins can do everything an admin does except delete.

Exceptions a sub admin keeps: their own notices, daily targets, milestone-checkpoint reset."""
from __future__ import annotations

from datetime import date

import pytest
import pytest_asyncio
from httpx import AsyncClient

from app.core.security import hash_password
from app.models.notice import Notice, NoticeStatus, NoticeType
from app.models.user import User, UserRole
from tests.conftest import admin_headers, emp_headers

DENIED = "Only the administrator can delete."

DELETE_URLS = [
    "/api/v1/employees/999999",
    "/api/v1/reports/999999",
    "/api/v1/sales-collections/999999",
    "/api/v1/settings/app/some-key",
    "/api/v1/teams/999999",
    "/api/v1/leads-workflow/999999",
    "/api/v1/outdoor-logs/999999",
    "/api/v1/app-activity/data?sim_number=01711111111",
    "/api/v1/app-activity/device?sim_number=01711111111",
]


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest_asyncio.fixture
async def sub_admin_user(db) -> User:
    user = User(
        full_name="Sub Admin",
        email="subadmin@sunsetgroup.com",
        username="subadmin",
        password_hash=hash_password("SubPass123"),
        role=UserRole.SUB_ADMIN,
        is_active=True,
    )
    db.add(user)
    await db.flush()
    await db.refresh(user)
    return user


@pytest.mark.asyncio
@pytest.mark.parametrize("url", DELETE_URLS)
async def test_sub_admin_cannot_delete(client: AsyncClient, sub_admin_user, url):
    h = await emp_headers(client, sub_admin_user, "SubPass123")
    r = await client.delete(url, headers=h)
    assert r.status_code == 403, (url, r.text)


@pytest.mark.asyncio
async def test_meeting_edit_yes_delete_admin_only(
    client: AsyncClient, no_commit, admin_user, sub_admin_user, employee_user
):
    eh = await emp_headers(client, employee_user)
    r = await client.post(
        "/api/v1/outdoor-logs",
        json={"visit_type": "team", "visit_date": date.today().isoformat(),
              "departure_time": "11:00 AM", "return_time": "12:00 PM"},
        headers=eh,
    )
    assert r.status_code in (200, 201), r.text
    log_id = r.json()["id"]

    sh = await emp_headers(client, sub_admin_user, "SubPass123")
    r = await client.put(f"/api/v1/outdoor-logs/{log_id}", json={"return_time": "12:30 PM"}, headers=sh)
    assert r.status_code == 200, r.text  # sub admin still edits
    r = await client.delete(f"/api/v1/outdoor-logs/{log_id}", headers=sh)
    assert (r.status_code, r.json()["detail"]) == (403, DENIED)

    r = await client.delete(f"/api/v1/outdoor-logs/{log_id}", headers=await admin_headers(client, admin_user))
    assert r.status_code == 200 and r.json()["success"] is True


@pytest.mark.asyncio
async def test_sub_admin_allowed_deletes(client: AsyncClient, no_commit, db, admin_user, sub_admin_user):
    mine = Notice(title="Mine", notice_type=NoticeType.TEXT, content="x",
                  status=NoticeStatus.PUBLISHED, created_by_id=sub_admin_user.id)
    theirs = Notice(title="Admin's", notice_type=NoticeType.TEXT, content="x",
                    status=NoticeStatus.PUBLISHED, created_by_id=admin_user.id)
    db.add_all([mine, theirs])
    await db.flush()
    sh = await emp_headers(client, sub_admin_user, "SubPass123")

    assert (await client.delete(f"/api/v1/notices/{theirs.id}", headers=sh)).status_code == 403
    assert (await client.delete(f"/api/v1/notices/{mine.id}", headers=sh)).status_code == 204
    # target and checkpoint reset are not blocked (404 = allowed, nothing to delete)
    assert (await client.delete("/api/v1/targets/999999", headers=sh)).status_code == 404
    r = await client.delete("/api/v1/reports/milestone-checkpoints?month=2026-01", headers=sh)
    assert r.status_code == 200, r.text
