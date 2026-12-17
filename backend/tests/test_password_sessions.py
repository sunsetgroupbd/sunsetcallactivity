"""A new password signs the user out on every device; logging in again with it works at once."""
from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient

from tests.conftest import admin_headers, emp_headers, get_token


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


@pytest.mark.asyncio
async def test_own_password_change_ends_old_sessions(client: AsyncClient, no_commit, employee_user):
    old = await emp_headers(client, employee_user)
    await asyncio.sleep(1.1)  # tokens carry whole seconds; a real session is older than the change
    r = await client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "EmpPass123", "new_password": "NewPass789!"},
        headers=old,
    )
    assert r.status_code == 200, r.text
    assert (await client.get("/api/v1/auth/me", headers=old)).status_code == 401
    # the new password works straight away
    new = {"Authorization": f"Bearer {await get_token(client, employee_user.username, 'NewPass789!')}"}
    assert (await client.get("/api/v1/auth/me", headers=new)).status_code == 200


@pytest.mark.asyncio
async def test_admin_password_reset_ends_user_sessions(client: AsyncClient, no_commit, admin_user, employee_user):
    old = await emp_headers(client, employee_user)
    assert (await client.get("/api/v1/auth/me", headers=old)).status_code == 200
    await asyncio.sleep(1.1)  # tokens carry whole seconds; a real session is older than the change

    r = await client.put(
        f"/api/v1/employees/{employee_user.id}", json={"password": "Reset1234!"}, headers=await admin_headers(client, admin_user)
    )
    assert r.status_code == 200, r.text
    assert (await client.get("/api/v1/auth/me", headers=old)).status_code == 401
    new = {"Authorization": f"Bearer {await get_token(client, employee_user.username, 'Reset1234!')}"}
    assert (await client.get("/api/v1/auth/me", headers=new)).status_code == 200


@pytest.mark.asyncio
async def test_admin_edit_without_password_keeps_sessions(client: AsyncClient, no_commit, admin_user, employee_user):
    old = await emp_headers(client, employee_user)
    r = await client.put(
        f"/api/v1/employees/{employee_user.id}", json={"full_name": "Employee Renamed"}, headers=await admin_headers(client, admin_user)
    )
    assert r.status_code == 200, r.text
    assert (await client.get("/api/v1/auth/me", headers=old)).status_code == 200
