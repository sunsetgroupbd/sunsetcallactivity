"""A too-large Employee ID gets a clear 422 message, not a database error."""
from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.services.hierarchy_io import employee_code
from app.models.user import User
from tests.conftest import admin_headers


@pytest.mark.asyncio
async def test_too_large_employee_id_is_a_clear_422(client: AsyncClient, admin_user, employee_user):
    h = await admin_headers(client, admin_user)
    r = await client.put(f"/api/v1/employees/{employee_user.id}", json={"id": 202611111111}, headers=h)
    assert r.status_code == 422, r.text
    assert "2147483647" in r.text and "SELECT" not in r.text

    r = await client.post(
        "/api/v1/employees",
        json={"id": 0, "full_name": "X", "email": "x@example.com", "username": "xuser", "password": "Password123"},
        headers=h,
    )
    assert r.status_code == 422


def test_custom_id_is_shown_as_typed():
    assert employee_code(User(id=11111111)) == "11111111"
    assert employee_code(User(id=20260012)) == "20260012"
