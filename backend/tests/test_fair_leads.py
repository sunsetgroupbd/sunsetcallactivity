"""Fairs (admin) and bulk fair-lead entry: numbers first, name and stage later."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from httpx import AsyncClient

from app.models.lead import Lead
from app.services.fair_service import normalize_bd_mobile
from tests.conftest import admin_headers, emp_headers

TODAY = date.today()


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


def test_normalize_bd_mobile():
    assert normalize_bd_mobile("01712-345678") == "01712345678"
    assert normalize_bd_mobile("+880 1712 345678") == "01712345678"
    assert normalize_bd_mobile("8801712345678") == "01712345678"
    assert normalize_bd_mobile("1712345678") == "01712345678"
    assert normalize_bd_mobile("0171234567") is None  # 10 digits
    assert normalize_bd_mobile("01212345678") is None  # not a mobile prefix
    assert normalize_bd_mobile("") is None


async def _fair(client, ah, name="Rehab Fair", days=(0, 2), active=True):
    r = await client.post(
        "/api/v1/fairs",
        json={"name": name, "start_date": (TODAY + timedelta(days=days[0])).isoformat(),
              "end_date": (TODAY + timedelta(days=days[1])).isoformat(), "place": "ICCB", "is_active": active},
        headers=ah,
    )
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.asyncio
async def test_fairs_admin_only_and_picker(client: AsyncClient, no_commit, admin_user, employee_user):
    ah = await admin_headers(client, admin_user)
    eh = await emp_headers(client, employee_user)
    r = await client.post("/api/v1/fairs", json={"name": "X Fair", "start_date": TODAY.isoformat(), "end_date": TODAY.isoformat()}, headers=eh)
    assert r.status_code == 403

    current = await _fair(client, ah, "Rehab Fair", (0, 2))
    await _fair(client, ah, "Old Fair", (-10, -8))
    await _fair(client, ah, "Closed Fair", (0, 1), active=False)
    r = await client.post("/api/v1/fairs", json={"name": "Bad", "start_date": TODAY.isoformat(),
                                               "end_date": (TODAY - timedelta(days=1)).isoformat()}, headers=ah)
    assert r.status_code == 422

    r = await client.get("/api/v1/fairs?current=true", headers=eh)
    assert [f["name"] for f in r.json()] == [current["name"]]
    r = await client.get("/api/v1/fairs", headers=eh)
    assert len(r.json()) == 3


@pytest.mark.asyncio
async def test_bulk_numbers_then_details(client: AsyncClient, no_commit, db, admin_user, employee_user, employee_user_2):
    ah = await admin_headers(client, admin_user)
    fair = await _fair(client, ah)
    # number already a lead of another executive
    db.add(Lead(name="Karim", phone="+8801811111111", source="fb_lead", status="hp",
                assigned_to_id=employee_user_2.id, lead_date=TODAY))
    await db.flush()

    eh = await emp_headers(client, employee_user)
    phones = ["01711-000001", "01711000001", "+8801711000002", "12345", "01811111111", ""]
    r = await client.post("/api/v1/fairs/leads/check", json={"phones": phones}, headers=eh)
    c = r.json()
    assert c["new"] == ["01711000001", "01711000002"]
    assert c["repeated"] == ["01711000001"]
    assert c["invalid"] == ["12345"]
    assert [(e["phone"], e["owner_name"], e["mine"]) for e in c["existing"]] == [("01811111111", employee_user_2.full_name, False)]

    r = await client.post("/api/v1/fairs/leads", json={"phones": phones, "fair_id": fair["id"]}, headers=eh)
    assert r.status_code == 200, r.text
    created = r.json()["created"]
    assert [(x["phone"], x["name"], x["fair_name"]) for x in created] == [
        ("01711000001", "", fair["name"]), ("01711000002", "", fair["name"])
    ]
    # saving again adds nothing: both are leads now
    r = await client.post("/api/v1/fairs/leads", json={"phones": phones, "fair_id": fair["id"]}, headers=eh)
    assert r.json()["created"] == []

    r = await client.get("/api/v1/fairs/leads?which=no_name", headers=eh)
    assert r.json()["no_name"] == 2 and len(r.json()["items"]) == 2

    ids = [x["id"] for x in created]
    r = await client.put("/api/v1/fairs/leads/details",
                         json={"items": [{"id": ids[0], "name": "Rahim", "status": "hp"}, {"id": ids[1], "status": "p"}]}, headers=eh)
    assert r.json()["updated"] == 3
    r = await client.get("/api/v1/fairs/leads?which=no_name", headers=eh)
    assert r.json()["no_name"] == 1

    # they show on the Call page list as fair leads with the fair name
    r = await client.get("/api/v1/leads-workflow?source=fair_lead", headers=eh)
    by_phone = {x["phone"]: x for x in r.json()["items"]}
    assert (by_phone["01711000001"]["name"], by_phone["01711000001"]["status"], by_phone["01711000001"]["fair_name"]) == ("Rahim", "hp", fair["name"])

    # someone else's lead cannot be edited
    eh2 = await emp_headers(client, employee_user_2, "EmpPass456")
    r = await client.put("/api/v1/fairs/leads/details", json={"items": [{"id": ids[0], "name": "X"}]}, headers=eh2)
    assert r.status_code == 403

    r = await client.get("/api/v1/fairs/report", headers=ah)
    row = next(f for f in r.json()["fairs"] if f["id"] == fair["id"])
    assert (row["stats"]["total"], row["stats"]["hp"], row["stats"]["p"], row["stats"]["no_name"], row["executives"]) == (2, 1, 1, 1, 1)


@pytest.mark.asyncio
async def test_no_fair_then_assign_and_delete(client: AsyncClient, no_commit, admin_user, employee_user):
    eh = await emp_headers(client, employee_user)
    # no fair set up yet: numbers are still saved
    r = await client.post("/api/v1/fairs/leads", json={"phones": ["01911000001", "01911000002"], "fair_id": None}, headers=eh)
    ids = [x["id"] for x in r.json()["created"]]
    assert len(ids) == 2

    ah = await admin_headers(client, admin_user)
    r = await client.get("/api/v1/fairs/report", headers=ah)
    assert r.json()["no_fair"]["total"] == 2

    fair = await _fair(client, ah)
    r = await client.get("/api/v1/fairs/leads?which=no_fair", headers=eh)
    assert r.json()["no_fair"] == 2
    r = await client.put("/api/v1/fairs/leads/fair", json={"lead_ids": ids, "fair_id": fair["id"]}, headers=eh)
    assert r.json()["updated"] == 2
    r = await client.get("/api/v1/fairs/leads?which=no_fair", headers=eh)
    assert r.json()["no_fair"] == 0

    # deleting a fair keeps its leads, with no fair
    r = await client.delete(f"/api/v1/fairs/{fair['id']}", headers=ah)
    assert r.status_code == 204
    r = await client.get("/api/v1/fairs/leads?which=no_fair", headers=eh)
    assert r.json()["no_fair"] == 2


@pytest.mark.asyncio
async def test_crm_fair_deleted_in_crm_can_be_deleted_when_unused(client: AsyncClient, no_commit, db, admin_user, employee_user):
    from app.services.crm_assignment_service import save_fairs

    ah = await admin_headers(client, admin_user)
    crm = [{"id": "c1", "name": "ICCB Fair"}, {"id": "c2", "name": "Rehab CRM Fair"}]
    ids = await save_fairs(db, crm)
    unused, used = ids["c1"], ids["c2"]
    eh = await emp_headers(client, employee_user)
    r = await client.post("/api/v1/fairs/leads", json={"phones": ["01911000009"], "fair_id": used}, headers=eh)
    assert r.status_code in (200, 201), r.text

    # still in the CRM: cannot delete here
    r = await client.delete(f"/api/v1/fairs/{unused}", headers=ah)
    assert r.status_code == 400

    # both deleted in the CRM (it may have no fairs left at all)
    await save_fairs(db, [])
    by_id = {f["id"]: f for f in (await client.get("/api/v1/fairs", headers=ah)).json()}
    assert by_id[unused]["crm_removed_at"] and by_id[unused]["is_active"] is False
    r = await client.delete(f"/api/v1/fairs/{used}", headers=ah)
    assert r.status_code == 400 and "1 lead" in r.json()["detail"]
    r = await client.delete(f"/api/v1/fairs/{unused}", headers=ah)
    assert r.status_code == 204

    # back in the CRM: the mark is cleared
    await save_fairs(db, [{"id": "c2", "name": "Rehab CRM Fair"}])
    by_id = {f["id"]: f for f in (await client.get("/api/v1/fairs", headers=ah)).json()}
    assert by_id[used]["crm_removed_at"] is None


@pytest.mark.asyncio
async def test_names_saved_with_numbers(client: AsyncClient, no_commit, admin_user, employee_user):
    eh = await emp_headers(client, employee_user)
    r = await client.post(
        "/api/v1/fairs/leads",
        json={
            "phones": ["01911000021", "+8801911000022", "01911000023"],
            "names": ["  Rahim   Uddin ", "", "Karim"],
            "fair_id": None,
        },
        headers=eh,
    )
    assert r.status_code == 200
    got = {x["phone"]: x["name"] for x in r.json()["created"]}
    assert got == {"01911000021": "Rahim Uddin", "01911000022": "", "01911000023": "Karim"}
    r = await client.get("/api/v1/fairs/leads?which=no_name", headers=eh)
    assert r.json()["no_name"] == 1
