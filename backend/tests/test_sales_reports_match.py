"""Reports count a quick entry (Sales page, by customer) the same as the old one-row form."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient

from app.models.lead import Lead
from tests.conftest import admin_headers, emp_headers

# who / which row: differs between the two employees on purpose
SKIP = {"id", "employee_id", "employee_name", "name", "full_name", "username", "designation", "phone",
        "customer_phone", "customer_name", "report_id", "created_at", "updated_at", "lead_id", "employee_code",
        "team_id", "team_name", "rank", "key", "customer_key", "job_id", "sl_no"}


def _today():
    return (datetime.now(timezone.utc) + timedelta(hours=6)).date()


def _diff(a, b, path=""):
    """paths where a and b differ (for a readable failure)"""
    if isinstance(a, dict) and isinstance(b, dict):
        return [d for k in sorted(set(a) | set(b)) for d in _diff(a.get(k), b.get(k), f"{path}.{k}")]
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return [d for i, (x, y) in enumerate(zip(a, b)) for d in _diff(x, y, f"{path}[{i}]")]
    return [] if a == b else [f"{path}: {a!r} != {b!r}"]


def _clean(v):
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items() if k not in SKIP}
    if isinstance(v, list):
        return [_clean(x) for x in v]
    return v


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


def _lines(day):
    due = (day + timedelta(days=5)).isoformat()
    return [
        {"category": "new_sales_collection", "amount": 200000, "payment_method": "cash"},
        {"category": "tb_collection", "amount": 50000, "payment_method": "bkash"},
        {"category": "new_sales_commit_payment_1", "amount": 300000, "expected_payment_date": due, "commitment_percentage": 80},
        {"category": "tb_commit_payment_1", "amount": 25000, "expected_payment_date": due},
    ]


def _emi_lines(day):
    return [
        {"category": "emi_collection", "amount": 15000, "payment_method": "cash"},
        {"category": "emi_commit_payment_1", "amount": 15000, "expected_payment_date": (day + timedelta(days=3)).isoformat()},
    ]


@pytest.mark.asyncio
async def test_reports_count_quick_entries_like_the_old_form(client: AsyncClient, db, no_commit, admin_user, employee_user, employee_user_2):
    day = _today()
    ha = await emp_headers(client, employee_user)
    hb = await emp_headers(client, employee_user_2, "EmpPass456")
    adm = await admin_headers(client, admin_user)

    # A: the new page, by customer
    sale = Lead(name="Karim Ali", phone="01711000001", source="fb_lead", status="hp", assigned_to_id=employee_user.id, lead_date=day, is_onboarded=False)
    emi = Lead(name="Jamal Mia", phone="01711000002", source="fb_lead", status="hp", assigned_to_id=employee_user.id, lead_date=day, is_onboarded=True)
    # B has the same customers in the system, but types them into the old form (no lead link)
    db.add_all([sale, emi,
                Lead(name="Karim Ali", phone="01711000003", source="fb_lead", status="hp", assigned_to_id=employee_user_2.id, lead_date=day, is_onboarded=False),
                Lead(name="Jamal Mia", phone="01711000004", source="fb_lead", status="hp", assigned_to_id=employee_user_2.id, lead_date=day, is_onboarded=True)])
    await db.flush()
    for lead, lines in ((sale, _lines(day)), (emi, _emi_lines(day))):
        r = await client.post("/api/v1/sales-collections/quick", json={"entry_date": day.isoformat(), "lead_id": lead.id, "reference": "MR-1", "lines": lines}, headers=ha)
        assert r.status_code == 201, r.text

    # B: the old form, one row at a time, same money
    rep = (await client.post("/api/v1/reports", json={"report_date": day.isoformat()}, headers=hb)).json()
    for name, phone, lines in (("Karim Ali", "01711000003", _lines(day)), ("Jamal Mia", "01711000004", _emi_lines(day))):
        for ln in lines:
            body = {**ln, "customer_name": name, "customer_phone": phone, "reference": "MR-1"}
            r = await client.post(f"/api/v1/reports/{rep['id']}/sales-collections", json=body, headers=hb)
            assert r.status_code == 201, r.text

    a_id, b_id = employee_user.id, employee_user_2.id
    month = day.strftime("%Y-%m")
    span = {"date_from": (day - timedelta(days=1)).isoformat(), "date_to": (day + timedelta(days=1)).isoformat()}

    async def get(url, **params):
        r = await client.get(url, params=params, headers=adm)
        assert r.status_code == 200, (url, r.text)
        return r.json()

    # the day's own totals, and the daily report summary (report page and print)
    day_summary = []
    for h in (ha, hb):
        rid = (await client.get(f"/api/v1/reports/by-date/{day.isoformat()}", headers=h)).json()["id"]
        r = await client.get(f"/api/v1/reports/{rid}/summary", headers=h)
        assert r.status_code == 200, r.text
        day_summary.append(_clean(r.json()))
        summary = (await client.get(f"/api/v1/reports/{rid}/sales-collections", headers=h)).json()
        got = sum(float(e["amount"]) for e in summary["entries"] if "_commit_" not in e["category"])
        due = sum(float(e["amount"]) for e in summary["entries"] if "_commit_" in e["category"])
        assert (float(got), float(due)) == (265000.0, 340000.0)
    assert not (d := _diff(*day_summary)), d[:15]
    sm = day_summary[0]
    assert (float(sm["actual_collection_bdt"]), float(sm["commitments_bdt"]), float(sm["total_tb_collection"]), float(sm["total_emi_collection"])) == (265000.0, 340000.0, 50000.0, 15000.0)

    # dashboard, monthly tracker, performance & collection, promises: A equals B
    for url, extra in (
        ("/api/v1/dashboard/sales-collection", span),
        ("/api/v1/dashboard/summary", span),
        ("/api/v1/monthly-tracker", {"month": month}),
        ("/api/v1/reports/employee-performance-collection", {"month": month}),
        ("/api/v1/sales-collections/commitments/pipeline", {}),
    ):
        a = await get(url, employee_id=a_id, **extra)
        b = await get(url, employee_id=b_id, **extra)
        assert not (d := _diff(_clean(a), _clean(b))), (url, d[:15])

    # executive collection sheet: A's row equals B's row
    sheet = await get("/api/v1/reports/executive-collection", date=day.isoformat(),
                      expect_from=day.isoformat(), expect_to=(day + timedelta(days=10)).isoformat())
    rows = {}

    def walk(v):
        if isinstance(v, dict):
            if v.get("employee_id") in (a_id, b_id):
                rows[v["employee_id"]] = v
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)

    walk(sheet)
    assert set(rows) == {a_id, b_id}, sheet
    assert not (d := _diff(_clean(rows[a_id]), _clean(rows[b_id]))), d[:15]
    r = rows[a_id]  # New Sale 200k + TB 50k, EMI 15k; promised 300k + 25k + 15k
    assert (r["new_sales"], r["emi"], r["total_collection"], r["expected"]) == (250000.0, 15000.0, 265000.0, 340000.0)
