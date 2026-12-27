"""Sales & Collection entered by customer (POST /sales-collections/quick)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient

from app.models.lead import Lead
from app.models.report import DailyActivityReport, ReportStatus
from tests.conftest import admin_headers, emp_headers

URL = "/api/v1/sales-collections/quick"


def _today():
    return (datetime.now(timezone.utc) + timedelta(hours=6)).date()


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


async def _lead(db, owner, onboarded: bool, phone: str) -> Lead:
    lead = Lead(name="Rahim Uddin", phone=phone, source="fb_lead", status="hp", assigned_to_id=owner.id,
                lead_date=_today(), is_onboarded=onboarded)
    db.add(lead)
    await db.flush()
    return lead


@pytest.mark.asyncio
async def test_emi_for_onboarded_customer_goes_into_that_days_report(client: AsyncClient, db, no_commit, employee_user):
    h = await emp_headers(client, employee_user)
    lead = await _lead(db, employee_user, True, "01711111111")
    day = _today() - timedelta(days=3)
    body = {
        "entry_date": day.isoformat(),
        "lead_id": lead.id,
        "lines": [
            {"category": "emi_collection", "amount": 15000, "payment_method": "bkash"},
            {"category": "emi_commit_payment_1", "amount": 15000, "expected_payment_date": (_today() + timedelta(days=27)).isoformat(), "commitment_percentage": 80},
        ],
    }
    r = await client.post(URL, json=body, headers=h)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["report_date"] == day.isoformat() and out["suggest_onboard"] is False
    assert [e["category"] for e in out["entries"]] == ["emi_collection", "emi_commit_payment_1"]
    assert all(e["lead_id"] == lead.id and e["customer_name"] == "Rahim Uddin" for e in out["entries"])
    assert out["entries"][0]["payment_method"] == "bkash" and out["entries"][1]["payment_method"] is None
    assert out["entries"][1]["commitment_percentage"] == 80 and out["entries"][0]["commitment_percentage"] is None

    report = await db.get(DailyActivityReport, out["report_id"])
    assert report.employee_id == employee_user.id and report.report_date == day

    hist = (await client.get(f"/api/v1/sales-collections/lead/{lead.id}", headers=h)).json()
    assert len(hist["entries"]) == 2

    # New Sale is not for an onboarded customer
    bad = {**body, "lines": [{"category": "new_sales_collection", "amount": 5000}]}
    assert (await client.post(URL, json=bad, headers=h)).status_code == 422


@pytest.mark.asyncio
async def test_new_sale_offers_onboard_but_does_not_onboard(client: AsyncClient, db, no_commit, employee_user):
    h = await emp_headers(client, employee_user)
    lead = await _lead(db, employee_user, False, "01722222222")
    body = {
        "entry_date": _today().isoformat(),
        "lead_id": lead.id,
        "lines": [
            {"category": "new_sales_collection", "amount": 200000, "payment_method": "cheque"},
            {"category": "tb_collection", "amount": 50000},
            {"category": "new_sales_commit_payment_1", "amount": 300000, "expected_payment_date": (_today() + timedelta(days=10)).isoformat()},
        ],
    }
    r = await client.post(URL, json=body, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["suggest_onboard"] is True
    await db.refresh(lead)
    assert lead.is_onboarded is False  # only offered, never automatic

    tb_only = {**body, "lines": [{"category": "tb_collection", "amount": 1000}]}
    assert (await client.post(URL, json=tb_only, headers=h)).json()["suggest_onboard"] is False

    no_date = {**body, "lines": [{"category": "tb_commit_payment_1", "amount": 1000}]}
    assert (await client.post(URL, json=no_date, headers=h)).status_code == 422
    emi = {**body, "lines": [{"category": "emi_collection", "amount": 1000}]}
    assert (await client.post(URL, json=emi, headers=h)).status_code == 422


@pytest.mark.asyncio
async def test_rules_for_dates_owners_and_typed_customers(
    client: AsyncClient, db, no_commit, employee_user, employee_user_2, admin_user
):
    h = await emp_headers(client, employee_user)
    line = [{"category": "other_collection", "amount": 500}]

    # Typed customer (not in the system)
    r = await client.post(URL, json={"entry_date": _today().isoformat(), "customer_name": "Walk-in", "customer_phone": "0179", "lines": line}, headers=h)
    assert r.status_code == 201 and r.json()["lead_id"] is None
    assert (await client.post(URL, json={"entry_date": _today().isoformat(), "lines": line}, headers=h)).status_code == 422

    # Up to 7 days back for an executive; no future dates
    old = {"entry_date": (_today() - timedelta(days=8)).isoformat(), "customer_name": "X", "lines": line}
    assert (await client.post(URL, json=old, headers=h)).status_code == 422
    future = {"entry_date": (_today() + timedelta(days=1)).isoformat(), "customer_name": "X", "lines": line}
    assert (await client.post(URL, json=future, headers=h)).status_code == 422

    # Someone else's customer
    other = await _lead(db, employee_user_2, False, "01733333333")
    mine = {"entry_date": _today().isoformat(), "lead_id": other.id, "lines": [{"category": "tb_collection", "amount": 10}]}
    assert (await client.post(URL, json=mine, headers=h)).status_code == 403

    # Admin: older dates, and the lead's owner is used
    ah = await admin_headers(client, admin_user)
    r = await client.post(URL, json={**mine, "entry_date": (_today() - timedelta(days=40)).isoformat()}, headers=ah)
    assert r.status_code == 201, r.text
    report = await db.get(DailyActivityReport, r.json()["report_id"])
    assert report.employee_id == employee_user_2.id

    # A submitted report is closed to the executive
    day = _today() - timedelta(days=1)
    db.add(DailyActivityReport(employee_id=employee_user.id, report_date=day, status=ReportStatus.SUBMITTED))
    await db.flush()
    closed = {"entry_date": day.isoformat(), "customer_name": "X", "lines": line}
    assert (await client.post(URL, json=closed, headers=h)).status_code == 403
