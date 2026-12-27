"""Group & team hierarchy: export to CSV, import back (existing staff only, no group needed)."""
from __future__ import annotations

import csv
import io

import pytest
from httpx import AsyncClient

from app.core.security import hash_password
from app.models.team import Team
from app.models.user import User, UserRole
from tests.conftest import admin_headers

EXPORT = "/api/v1/teams/hierarchy/export"
IMPORT = "/api/v1/teams/hierarchy/import"


@pytest.fixture
def no_commit(monkeypatch, db):
    monkeypatch.setattr(db, "commit", db.flush)


async def _staff(db, username, role=UserRole.EMPLOYEE, team=None, manager=None):
    u = User(full_name=username.title(), email=f"{username}@x.com", username=username, password_hash=hash_password("x"),
             role=role, is_active=True, team_id=team.id if team else None, reporting_manager_id=manager.id if manager else None)
    db.add(u)
    await db.flush()
    return u


def _csv(*rows):
    out = io.StringIO()
    csv.writer(out).writerows(rows)
    return out.getvalue()


HEAD = ["Group", "Director", "Role", "Username", "Name", "Phone", "Reports To"]


@pytest.mark.asyncio
async def test_export_then_import_back(client: AsyncClient, db, no_commit, admin_user):
    h = await admin_headers(client, admin_user)
    g = Team(name="Alpha", director_name="Mr Director", display_order=1, is_active=True)
    db.add(g)
    await db.flush()
    co = await _staff(db, "co1", UserRole.CO, g)
    tl = await _staff(db, "tl1", UserRole.TL, g, co)
    await _staff(db, "ex1", UserRole.EMPLOYEE, g, tl)
    # an independent team: no group, no C.O.
    itl = await _staff(db, "tl2", UserRole.TL)
    await _staff(db, "ex2", UserRole.EMPLOYEE, None, itl)

    r = await client.get(EXPORT, headers=h)
    assert r.status_code == 200, r.text
    rows = list(csv.reader(io.StringIO(r.json()["csv"])))
    assert rows[0] == HEAD[:3] + ["Employee ID"] + HEAD[3:]
    body = {row[4]: row for row in rows[1:]}
    assert "admin" not in body  # admins are left out
    ex1 = body["ex1"]
    assert ex1[:3] + ex1[4:] == ["Alpha", "Mr Director", "Executive", "ex1", "Ex1", "", "tl1"]
    assert ex1[3].isdigit() and len(ex1[3]) == 8  # same ID as the website shows
    assert body["ex2"][0] == "" and body["ex2"][7] == "tl2"

    # the same file back: nothing changes
    r = await client.post(IMPORT, json={"csv": r.json()["csv"]}, headers=h)
    out = r.json()
    assert out["errors"] == [] and out["changes"] == [] and out["unchanged"] == 5


@pytest.mark.asyncio
async def test_import_moves_people_and_makes_groups(client: AsyncClient, db, no_commit, admin_user):
    h = await admin_headers(client, admin_user)
    tl = await _staff(db, "tl1", UserRole.TL)
    ex = await _staff(db, "ex1")
    loner = await _staff(db, "ex9")
    text = _csv(HEAD,
                ["Beta", "Ms Boss", "T.L.", "tl1", "", "", ""],
                ["Beta", "", "Executive", "ex1", "", "", "tl1"],
                ["", "", "", "ex9", "", "", ""])

    # check first: nothing saved
    r = await client.post(IMPORT, json={"csv": text}, headers=h)
    out = r.json()
    assert out["errors"] == [] and out["applied"] is False
    assert out["new_groups"] == ["Beta"]
    assert {c["username"] for c in out["changes"]} == {"tl1", "ex1"} and out["unchanged"] == 1
    await db.refresh(ex)
    assert ex.team_id is None

    r = await client.post(IMPORT, json={"csv": text, "apply": True}, headers=h)
    assert r.json()["applied"] is True
    beta = next(t for t in (await db.execute(Team.__table__.select())).all() if t.name == "Beta")
    await db.refresh(tl)
    await db.refresh(ex)
    await db.refresh(loner)
    assert tl.team_id == beta.id and beta.director_name == "Ms Boss"
    assert ex.team_id == beta.id and ex.reporting_manager_id == tl.id
    assert loner.team_id is None


@pytest.mark.asyncio
async def test_import_errors_save_nothing(client: AsyncClient, db, no_commit, admin_user):
    h = await admin_headers(client, admin_user)
    g1 = Team(name="One", display_order=1, is_active=True)
    g2 = Team(name="Two", display_order=2, is_active=True)
    db.add_all([g1, g2])
    await db.flush()
    tl = await _staff(db, "tl1", UserRole.TL, g1)
    ex = await _staff(db, "ex1", UserRole.EMPLOYEE, g1, tl)
    await _staff(db, "ex2", UserRole.EMPLOYEE, g1)
    text = _csv(HEAD,
                ["One", "", "Executive", "ghost", "", "", ""],      # not staff
                ["One", "", "Boss", "ex2", "", "", ""],             # bad role
                ["Two", "", "Executive", "ex1", "", "", "tl1"],     # manager in another group
                ["One", "", "Executive", "admin", "", "", ""],      # admin account
                ["One", "", "T.L.", "tl1", "", "", "ex2"])          # T.L. under an executive
    r = await client.post(IMPORT, json={"csv": text, "apply": True}, headers=h)
    out = r.json()
    assert out["applied"] is False
    assert [e["row"] for e in out["errors"]] == [2, 3, 4, 5, 6]
    await db.refresh(ex)
    assert ex.team_id == g1.id  # untouched

    # a column left out keeps that field; no Username column is refused
    r = await client.post(IMPORT, json={"csv": _csv(["Username", "Reports To"], ["ex2", "tl1"]), "apply": True}, headers=h)
    assert r.json()["applied"] is True
    r = await client.post(IMPORT, json={"csv": _csv(["Name"], ["x"])}, headers=h)
    assert r.json()["errors"][0]["row"] == 1


@pytest.mark.asyncio
async def test_executive_report_shows_independent_teams(client: AsyncClient, db, no_commit, admin_user):
    h = await admin_headers(client, admin_user)
    itl = await _staff(db, "tl2", UserRole.TL)
    await _staff(db, "ex2", UserRole.EMPLOYEE, None, itl)
    await _staff(db, "ex9")  # nobody above, no group

    sheet = (await client.get("/api/v1/reports/executive-collection", headers=h)).json()
    groups = {g["team_name"]: g for g in sheet["teams"]}
    ind = groups["Independent Teams (no group)"]
    assert [(c["co_name"], [r["name"] for r in c["rows"]]) for c in ind["co_groups"]] == [("Tl2", ["Tl2", "Ex2"])]
    unassigned = [r["name"] for c in groups["Unassigned Staff"]["co_groups"] for r in c["rows"]]
    assert "Ex9" in unassigned and "Ex2" not in unassigned
