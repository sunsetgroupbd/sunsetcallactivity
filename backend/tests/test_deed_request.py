"""Deed request: an onboarded customer's deed is asked from the CR portal, once."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from httpx import AsyncClient

from app.models.lead import Lead
from app.services import lead_service
from app.repositories.settings_repo import SettingsRepository
from tests.conftest import admin_headers, emp_headers


def _today():
    return (datetime.now(timezone.utc) + timedelta(hours=6)).date()


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


class _Portal:
    """Stands in for the portal: records each POST, answers with ``code``."""

    def __init__(self, monkeypatch, code=200):
        self.calls = []
        self.code = code
        portal = self

        class Client:  # only the dashboard's own call to the portal, not the test client
            def __init__(self, *a, **k):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False

            async def post(self, url, json=None, headers=None, **_):
                portal.calls.append({"url": url, "json": json, "headers": headers})
                return httpx.Response(portal.code, text='{"ok": true}', request=httpx.Request("POST", url))

        monkeypatch.setattr(lead_service.httpx, "AsyncClient", Client)


async def _lead(db, owner, onboarded=True):
    lead = Lead(name="Karim Ali", phone="01711000009", source="fb_lead", status="hp", assigned_to_id=owner.id,
                lead_date=_today(), is_onboarded=onboarded, onboarded_at=datetime.now(timezone.utc) if onboarded else None)
    db.add(lead)
    await db.flush()
    return lead


@pytest.mark.asyncio
async def test_deed_request_goes_to_the_portal_once(client: AsyncClient, db, no_commit, monkeypatch, employee_user, employee_user_2, admin_user):
    portal = _Portal(monkeypatch)
    repo = SettingsRepository(db)
    await repo.upsert("integrations", "onboard_webhook_url", "https://portal.example/api/onboard")
    await repo.upsert("integrations", "onboard_api_key", "test-key")
    h = await emp_headers(client, employee_user)
    lead = await _lead(db, employee_user)
    url = f"/api/v1/leads-workflow/{lead.id}/deed-request"

    # someone else's customer: no
    other = await emp_headers(client, employee_user_2, "EmpPass456")
    assert (await client.post(url, json={}, headers=other)).status_code == 403

    r = await client.post(url, json={"note": "Plot B-12, booking money paid"}, headers=h)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["success"] is True and out["lead"]["deed_requested_at"] and out["lead"]["deed_requested_by_name"] == employee_user.full_name

    # no Deed URL set: same URL and key as onboarding, told apart by "event"
    sent = portal.calls[-1]
    assert sent["url"] == "https://portal.example/api/onboard"
    assert sent["headers"]["X-API-Key"] == "test-key" and sent["headers"]["Authorization"] == "Bearer test-key"
    body = sent["json"]
    assert body["event"] == "lead.deed_requested"
    assert body["lead"]["id"] == lead.id and body["lead"]["phone"] == "01711000009" and body["lead"]["owner"]["id"] == employee_user.id
    assert body["deed_request"]["note"] == "Plot B-12, booking money paid"
    assert body["deed_request"]["requested_by"]["id"] == employee_user.id

    # once only
    r = await client.post(url, json={}, headers=h)
    assert r.status_code == 400
    assert len(portal.calls) == 1

    # the onboarded list shows it
    listed = (await client.get("/api/v1/leads-workflow/onboarded", headers=h)).json()
    row = next(x for x in listed["items"] if x["id"] == lead.id)
    assert row["deed_requested_at"] and row["deed_request_response"].startswith("HTTP 200")

    # a Deed URL of its own wins
    await repo.upsert("integrations", "deed_request_url", "https://portal.example/api/deed")
    lead2 = await _lead(db, employee_user)
    adm = await admin_headers(client, admin_user)
    assert (await client.post(f"/api/v1/leads-workflow/{lead2.id}/deed-request", headers=adm)).status_code == 200
    assert portal.calls[-1]["url"] == "https://portal.example/api/deed"


@pytest.mark.asyncio
async def test_deed_request_rules_and_retry(client: AsyncClient, db, no_commit, monkeypatch, employee_user):
    portal = _Portal(monkeypatch, code=500)
    h = await emp_headers(client, employee_user)

    # not onboarded yet
    fresh = await _lead(db, employee_user, onboarded=False)
    r = await client.post(f"/api/v1/leads-workflow/{fresh.id}/deed-request", json={}, headers=h)
    assert r.status_code == 400

    lead = await _lead(db, employee_user)
    url = f"/api/v1/leads-workflow/{lead.id}/deed-request"

    # no portal URL yet: kept, not sent; can be sent later
    r = await client.post(url, json={}, headers=h)
    assert r.status_code == 200 and r.json()["success"] is False
    assert portal.calls == [] and r.json()["lead"]["deed_requested_at"]

    # portal down: kept, can be sent again
    await SettingsRepository(db).upsert("integrations", "onboard_webhook_url", "https://portal.example/api/onboard")
    r = await client.post(url, json={}, headers=h)
    assert r.json()["success"] is False and r.json()["webhook_status_code"] == 500
    first_at = r.json()["lead"]["deed_requested_at"]

    portal.code = 201
    r = await client.post(url, json={}, headers=h)
    assert r.json()["success"] is True and len(portal.calls) == 2
    assert r.json()["lead"]["deed_requested_at"] == first_at  # the first ask stays the request date
