"""Group & team hierarchy as a CSV file: export it, edit it in Excel, import it back.

One row per staff member (admins and sub admins are left out):

    Group, Director, Role, Username, Name, Phone, Reports To

* ``Username`` finds the person (existing staff only; nobody is created).
* ``Group`` blank = no group (an independent team or a lone executive). A group that
  does not exist yet is made.
* ``Role``: C.O., T.L. or Executive; blank keeps the current role.
* ``Reports To``: the manager's username; blank = nobody above (straight under the
  group, or independent). An Executive reports to a T.L. or C.O., a T.L. to a C.O.
* ``Director`` (optional) sets the group's director; ``Name`` and ``Phone`` are for
  reading only.
* A column missing from the file leaves that field as it is; people not in the file
  are not touched.

Import first shows what would change (``apply=False``); nothing is saved while any row
has an error.
"""
from __future__ import annotations

import csv
from datetime import datetime
import io
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.team import Team
from app.models.user import User, UserRole

COLUMNS = ["Group", "Director", "Role", "Username", "Name", "Phone", "Reports To"]
# Export also writes "Employee ID" (after Role); import reads it for nothing — staff are matched by Username
EXPORT_COLUMNS = COLUMNS[:3] + ["Employee ID"] + COLUMNS[3:]
MANAGEMENT = (UserRole.ADMIN, UserRole.SUB_ADMIN)
ROLE_OUT = {UserRole.CO: "C.O.", UserRole.TL: "T.L.", UserRole.EMPLOYEE: "Executive"}
ROLE_RANK = {UserRole.CO: 0, UserRole.TL: 1, UserRole.EMPLOYEE: 2}
MAX_ROWS = 5000


def _role_in(text: str) -> Tuple[Optional[UserRole], bool]:
    """(role, ok). Blank -> (None, True) = keep the current role."""
    t = "".join(ch for ch in text.lower() if ch.isalpha())
    if not t:
        return None, True
    if t in ("co", "coordinator", "coord"):
        return UserRole.CO, True
    if t in ("tl", "teamleader", "teamlead", "leader", "lead"):
        return UserRole.TL, True
    if t in ("executive", "exec", "employee", "salesexecutive", "se", "member"):
        return UserRole.EMPLOYEE, True
    return None, False


def employee_code(u: User) -> str:
    """Same text as formatEmployeeId() on the website (e.g. 20260012)."""
    i = u.id or 0
    if i <= 0:
        return ""
    if 20000000 <= i < 30000000:
        return str(i)
    if 2000000 <= i < 3000000:
        return f"{i // 1000}{i % 1000:04d}"
    if i >= 10000:
        return str(i)  # a custom ID (e.g. 11111111) is shown as typed
    year = u.created_at.year if u.created_at and u.created_at.year >= 2000 else datetime.now().year
    return f"{year}{i:04d}"


def _clean(v: Optional[str]) -> str:
    return (v or "").strip()


async def export_csv(db: AsyncSession) -> str:
    teams = {t.id: t for t in (await db.execute(select(Team))).scalars()}
    users = [
        u
        for u in (await db.execute(select(User).where(User.is_active.is_(True)))).scalars()
        if u.role not in MANAGEMENT
    ]
    by_id = {u.id: u for u in users}

    def sort_key(u: User):
        t = teams.get(u.team_id) if u.team_id else None
        return (t is None, t.display_order if t else 0, t.name.lower() if t else "", ROLE_RANK.get(u.role, 3), u.full_name.lower())

    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(EXPORT_COLUMNS)
    for u in sorted(users, key=sort_key):
        t = teams.get(u.team_id) if u.team_id else None
        mgr = by_id.get(u.reporting_manager_id) if u.reporting_manager_id else None
        w.writerow([
            t.name if t else "",
            (t.director_name or "") if t else "",
            ROLE_OUT.get(u.role, "Executive"),
            employee_code(u),
            u.username,
            u.full_name,
            u.phone or "",
            mgr.username if mgr else "",
        ])
    return out.getvalue()


async def import_csv(db: AsyncSession, text: str, apply: bool) -> dict:
    errors: List[dict] = []
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")))
    rows = [r for r in reader if any(c.strip() for c in r)]
    if not rows:
        return _result(errors=[{"row": 0, "message": "The file is empty."}])
    head = [h.strip().lower() for h in rows[0]]
    col = {name: head.index(name.lower()) for name in COLUMNS if name.lower() in head}
    if "Username" not in col:
        return _result(errors=[{"row": 1, "message": "No Username column. Export the file first and use its columns."}])
    if len(rows) - 1 > MAX_ROWS:
        return _result(errors=[{"row": 0, "message": f"Too many rows (at most {MAX_ROWS})."}])

    def cell(r: List[str], name: str) -> Optional[str]:
        i = col.get(name)
        if i is None:
            return None  # column not in the file: keep the field
        return _clean(r[i]) if i < len(r) else ""

    users = list((await db.execute(select(User))).scalars())
    by_username = {u.username.lower(): u for u in users}
    teams = list((await db.execute(select(Team))).scalars())
    team_by_name = {t.name.strip().lower(): t for t in teams}

    # 1. read every row
    plan: Dict[int, dict] = {}  # user id -> wanted values
    seen: Dict[str, int] = {}
    new_groups: Dict[str, dict] = {}  # lower name -> {name, director}
    director_changes: Dict[str, Tuple[Optional[str], str]] = {}
    for n, r in enumerate(rows[1:], start=2):
        uname = cell(r, "Username") or ""
        if not uname:
            errors.append({"row": n, "message": "Username is empty."})
            continue
        u = by_username.get(uname.lower())
        if not u:
            errors.append({"row": n, "message": f"No staff with username '{uname}'. Add new staff in the Employees page first."})
            continue
        if u.role in MANAGEMENT:
            errors.append({"row": n, "message": f"{u.full_name} is an admin account; change it in the Employees page."})
            continue
        if uname.lower() in seen:
            errors.append({"row": n, "message": f"'{uname}' is also on row {seen[uname.lower()]}."})
            continue
        seen[uname.lower()] = n

        want: dict = {"row": n}
        role_txt = cell(r, "Role")
        if role_txt is not None:
            role, ok = _role_in(role_txt)
            if not ok:
                errors.append({"row": n, "message": f"Role '{role_txt}' is not C.O., T.L. or Executive."})
                continue
            if role:
                want["role"] = role

        group = cell(r, "Group")
        director = cell(r, "Director")
        if group is not None:
            want["group"] = group  # "" = no group
            key = group.lower()
            if group and key not in team_by_name and key not in new_groups:
                new_groups[key] = {"name": group, "director": director or None}
            if group and director:
                t = team_by_name.get(key)
                if t and (t.director_name or "") != director:
                    director_changes[group] = (t.director_name, director)
                elif key in new_groups and not new_groups[key]["director"]:
                    new_groups[key]["director"] = director

        boss = cell(r, "Reports To")
        if boss is not None:
            if not boss:
                want["manager"] = None
            else:
                m = by_username.get(boss.lower())
                if not m:
                    errors.append({"row": n, "message": f"Reports To '{boss}' is not a staff username."})
                    continue
                if m.id == u.id:
                    errors.append({"row": n, "message": f"{u.full_name} cannot report to themselves."})
                    continue
                want["manager"] = m.id
        plan[u.id] = want

    # 2. the hierarchy after the import
    by_id = {u.id: u for u in users}

    def role_of(uid: int) -> UserRole:
        return plan.get(uid, {}).get("role", by_id[uid].role)

    def group_of(uid: int) -> str:
        p = plan.get(uid, {})
        if "group" in p:
            return p["group"].lower()
        t = next((t for t in teams if t.id == by_id[uid].team_id), None)
        return t.name.strip().lower() if t else ""

    def manager_of(uid: int) -> Optional[int]:
        p = plan.get(uid, {})
        return p["manager"] if "manager" in p else by_id[uid].reporting_manager_id

    for uid, want in plan.items():
        u, n = by_id[uid], want["row"]
        mid = manager_of(uid)
        if mid is None or mid not in by_id:
            continue
        m, mr, r = by_id[mid], role_of(mid), role_of(uid)
        if m.role in MANAGEMENT:
            continue  # reporting to an admin: allowed as before
        if r == UserRole.CO:
            errors.append({"row": n, "message": f"{u.full_name} is a C.O.; a C.O. has nobody above (leave Reports To blank)."})
        elif r == UserRole.TL and mr != UserRole.CO:
            errors.append({"row": n, "message": f"T.L. {u.full_name} can only report to a C.O. ({m.full_name} is {ROLE_OUT.get(mr, mr.value)})."})
        elif r == UserRole.EMPLOYEE and mr not in (UserRole.CO, UserRole.TL):
            errors.append({"row": n, "message": f"{u.full_name} can only report to a T.L. or C.O. ({m.full_name} is {ROLE_OUT.get(mr, mr.value)})."})
        elif group_of(uid) and group_of(mid) and group_of(uid) != group_of(mid):
            errors.append({"row": n, "message": f"{u.full_name} and their manager {m.full_name} are in different groups."})
        # a loop (A above B above A)
        seen_ids, cur = {uid}, mid
        while cur is not None and cur in by_id:
            if cur in seen_ids:
                errors.append({"row": n, "message": f"{u.full_name}: Reports To makes a loop."})
                break
            seen_ids.add(cur)
            cur = manager_of(cur)

    # 3. what changes
    team_name = {t.id: t.name for t in teams}
    changes: List[dict] = []
    for uid, want in sorted(plan.items(), key=lambda kv: kv[1]["row"]):
        u, diff = by_id[uid], {}
        if "role" in want and want["role"] != u.role:
            diff["role"] = [ROLE_OUT.get(u.role, u.role.value), ROLE_OUT[want["role"]]]
        if "group" in want:
            old = team_name.get(u.team_id, "") if u.team_id else ""
            if old.strip().lower() != want["group"].lower():
                diff["group"] = [old or None, want["group"] or None]
        if "manager" in want and want["manager"] != u.reporting_manager_id:
            old_m = by_id.get(u.reporting_manager_id) if u.reporting_manager_id else None
            new_m = by_id.get(want["manager"]) if want["manager"] else None
            diff["reports_to"] = [old_m.full_name if old_m else None, new_m.full_name if new_m else None]
        if diff:
            changes.append({"row": want["row"], "username": u.username, "name": u.full_name, "changes": diff})

    result = _result(
        rows=len(rows) - 1,
        changes=changes,
        unchanged=len(plan) - len(changes),
        new_groups=[g["name"] for g in new_groups.values()],
        director_changes=[{"group": g, "from": a, "to": b} for g, (a, b) in director_changes.items()],
        errors=sorted(errors, key=lambda e: e["row"]),
    )
    if not apply or errors:
        return result

    # 4. save
    order = (await db.execute(select(func.coalesce(func.max(Team.display_order), 0)))).scalar() or 0
    for g in new_groups.values():
        order += 1
        t = Team(name=g["name"], director_name=g["director"], display_order=order, is_active=True)
        db.add(t)
        await db.flush()
        team_by_name[g["name"].lower()] = t
    for g, (_, b) in director_changes.items():
        team_by_name[g.lower()].director_name = b
    for uid, want in plan.items():
        u = by_id[uid]
        if "role" in want:
            u.role = want["role"]
        if "group" in want:
            u.team_id = team_by_name[want["group"].lower()].id if want["group"] else None
        if "manager" in want:
            u.reporting_manager_id = want["manager"]
    await db.commit()
    result["applied"] = True
    return result


def _result(**kw) -> dict:
    base = {"rows": 0, "changes": [], "unchanged": 0, "new_groups": [], "director_changes": [], "errors": [], "applied": False}
    base.update(kw)
    return base
