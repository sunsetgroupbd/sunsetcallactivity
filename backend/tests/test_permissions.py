"""Tests for employee/admin permissions."""
from __future__ import annotations

import pytest
from httpx import AsyncClient

from tests.conftest import admin_headers, emp_headers


@pytest.mark.asyncio
async def test_admin_can_create_employee(client: AsyncClient, admin_user):
    headers = await admin_headers(client, admin_user)
    resp = await client.post(
        "/api/v1/employees",
        json={
            "full_name": "New Employee",
            "email": "new@sunsetgroup.com",
            "username": "newuser",
            "password": "SecurePass99",
            "role": "employee",
        },
        headers=headers,
    )
    assert resp.status_code == 201
    assert resp.json()["username"] == "newuser"
    # Password hash must never be returned
    assert "password" not in resp.json()
    assert "password_hash" not in resp.json()


@pytest.mark.asyncio
async def test_employee_cannot_create_employee(client: AsyncClient, employee_user):
    headers = await emp_headers(client, employee_user)
    resp = await client.post(
        "/api/v1/employees",
        json={
            "full_name": "Hacker",
            "email": "hacker@sunsetgroup.com",
            "username": "hacker",
            "password": "HackPass123",
            "role": "admin",
        },
        headers=headers,
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_duplicate_email_rejected(client: AsyncClient, admin_user, employee_user):
    headers = await admin_headers(client, admin_user)
    resp = await client.post(
        "/api/v1/employees",
        json={
            "full_name": "Dup",
            "email": employee_user.email,
            "username": "uniqueuser99",
            "password": "SecurePass99",
            "role": "employee",
        },
        headers=headers,
    )
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_employee_can_read_own_profile(client: AsyncClient, employee_user):
    headers = await emp_headers(client, employee_user)
    resp = await client.get(f"/api/v1/employees/{employee_user.id}", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["id"] == employee_user.id


@pytest.mark.asyncio
async def test_employee_cannot_read_other_profile(
    client: AsyncClient, employee_user, employee_user_2
):
    h2 = await emp_headers(client, employee_user_2, "EmpPass456")
    resp = await client.get(f"/api/v1/employees/{employee_user.id}", headers=h2)
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_admin_cannot_delete_self(client: AsyncClient, admin_user):
    headers = await admin_headers(client, admin_user)
    resp = await client.delete(f"/api/v1/employees/{admin_user.id}", headers=headers)
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_employee_performance_requires_admin(client: AsyncClient, employee_user):
    headers = await emp_headers(client, employee_user)
    resp = await client.get("/api/v1/dashboard/employee-performance", headers=headers)
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_sub_admin_cannot_grant_management_roles(
    client: AsyncClient, db, admin_user, employee_user
):
    from app.core.security import hash_password
    from app.models.user import User, UserRole
    from tests.conftest import get_token

    sub = User(
        full_name="Sub Admin",
        email="sub@sunsetgroup.com",
        username="subadmin",
        password_hash=hash_password("SubPass123"),
        role=UserRole.SUB_ADMIN,
        is_active=True,
    )
    db.add(sub)
    await db.flush()
    await db.refresh(sub)
    h = {"Authorization": f"Bearer {await get_token(client, 'subadmin', 'SubPass123')}"}

    def body(username: str, role: str) -> dict:
        return {
            "full_name": username,
            "email": f"{username}@sunsetgroup.com",
            "username": username,
            "password": "SecurePass99",
            "role": role,
        }

    # Sub admin may create ordinary staff, not Admin / Sub Admin
    assert (await client.post("/api/v1/employees", json=body("staff1", "tl"), headers=h)).status_code == 201
    for role in ("admin", "sub_admin"):
        r = await client.post("/api/v1/employees", json=body(f"x{role}", role), headers=h)
        assert r.status_code == 403, r.text

    # Cannot promote itself or an employee
    assert (await client.put(f"/api/v1/employees/{sub.id}", json={"role": "admin"}, headers=h)).status_code == 403
    assert (
        await client.put(f"/api/v1/employees/{employee_user.id}", json={"role": "sub_admin"}, headers=h)
    ).status_code == 403
    # Can still edit its own details and ordinary staff
    assert (await client.put(f"/api/v1/employees/{sub.id}", json={"phone": "01700000000"}, headers=h)).status_code == 200
    assert (await client.put(f"/api/v1/employees/{employee_user.id}", json={"role": "co"}, headers=h)).status_code == 200
    # Cannot touch the admin account
    assert (
        await client.put(f"/api/v1/employees/{admin_user.id}", json={"phone": "1"}, headers=h)
    ).status_code == 403

    # Admin keeps full control
    ah = await admin_headers(client, admin_user)
    assert (await client.post("/api/v1/employees", json=body("newsub", "sub_admin"), headers=ah)).status_code == 201
    assert (await client.put(f"/api/v1/employees/{sub.id}", json={"role": "admin"}, headers=ah)).status_code == 200


@pytest.mark.asyncio
async def test_sub_admin_bulk_team_assign_cannot_escalate(
    client: AsyncClient, db, admin_user, employee_user, monkeypatch
):
    # The endpoint commits; keep everything inside this test's rollback
    monkeypatch.setattr(db, "commit", db.flush)
    from app.core.security import hash_password
    from app.models.team import Team
    from app.models.user import User, UserRole
    from tests.conftest import get_token

    sub = User(
        full_name="Sub Two",
        email="sub2@sunsetgroup.com",
        username="subtwo",
        password_hash=hash_password("SubPass123"),
        role=UserRole.SUB_ADMIN,
        is_active=True,
    )
    team = Team(name="Team Test")
    db.add_all([sub, team])
    await db.flush()
    h = {"Authorization": f"Bearer {await get_token(client, 'subtwo', 'SubPass123')}"}
    url = f"/api/v1/teams/{team.id}/assign"

    def body(ids, role):
        return {"team_id": team.id, "employee_ids": ids, "role": role}

    assert (await client.post(url, json=body([sub.id], "admin"), headers=h)).status_code == 403
    assert (await client.post(url, json=body([admin_user.id], "employee"), headers=h)).status_code == 403
    ok = await client.post(url, json={**body([employee_user.id], "tl"), "reporting_manager_id": 0}, headers=h)
    assert ok.status_code == 200, ok.text
    await db.refresh(employee_user)
    assert employee_user.team_id == team.id and employee_user.role == UserRole.TL
