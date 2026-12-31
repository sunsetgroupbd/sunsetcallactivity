"""Sunset Android app: store uploaded calls / app usage and build the App Call Report.

Employee matching: every row carries the normalized company SIM number (last 10 digits).
Reports match it to `users.phone` at read time; numbers that match nobody are listed
as "unmatched" and never counted for any employee.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Iterable, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.app_activity import AppCallRecord, AppDevice, AppUsageDaily
from app.models.user import User, UserRole
from app.schemas.app_activity import (
    AppCallItem,
    AppCallListResponse,
    AppCallSyncRequest,
    AppCallSyncResponse,
    AppDeviceInfo,
    AppPingResponse,
    AppReportResponse,
    AppUsageItem,
    AppUsageListResponse,
    AppUsageSyncRequest,
    AppUsageSyncResponse,
    CallTotals,
    DeviceStatus,
    EmployeeAppRow,
    RecordResult,
    UsageTotals,
)

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
CALL_TYPES = {"outgoing", "incoming", "missed", "rejected"}
MAX_CALL_SEC = 86400
MAX_LIST_ROWS = 2000

# Package → report column. Everything else is "Other".
APP_GROUPS: dict[str, str] = {
    "com.google.android.youtube": "YouTube",
    "com.google.android.apps.youtube.music": "YouTube",
    "com.facebook.katana": "Facebook",
    "com.facebook.lite": "Facebook",
    "com.facebook.orca": "Messenger",
    "com.facebook.mlite": "Messenger",
    "com.zhiliaoapp.musically": "TikTok",
    "com.ss.android.ugc.trill": "TikTok",
    "com.zhiliaoapp.musically.go": "TikTok",
}
GROUPS = ["YouTube", "Facebook", "Messenger", "TikTok", "Other"]

# Work apps (staff call clients on WhatsApp): never stored or counted as app usage
EXCLUDED_PACKAGES = {"com.whatsapp", "com.whatsapp.w4b"}


def normalize_sim(number: Optional[str]) -> str:
    """Last 10 digits (01XXXXXXXXX, +8801…, 8801… all match); '' if too short."""
    digits = "".join(ch for ch in (number or "") if ch.isdigit())
    return digits[-10:] if len(digits) >= 10 else ""


def app_group(package: str) -> str:
    return APP_GROUPS.get(package, "Other")


def _aware(dt: datetime) -> datetime:
    """Naive times from the phone are Dhaka local time."""
    return dt.replace(tzinfo=DHAKA_TZ) if dt.tzinfo is None else dt


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _utc_bounds(date_from: date, date_to: date) -> tuple[datetime, datetime]:
    start = datetime.combine(date_from, time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=DHAKA_TZ).astimezone(timezone.utc)
    return start, end


def _hhmm(value: str, default: time) -> time:
    try:
        h, m = value.strip().split(":")
        return time(int(h), int(m))
    except (ValueError, AttributeError):
        return default


def office_window() -> tuple[time, time, set[int]]:
    start = _hhmm(settings.APP_OFFICE_START, time(10, 0))
    end = _hhmm(settings.APP_OFFICE_END, time(19, 0))
    off = {int(x) for x in settings.APP_OFFICE_OFF_DAYS.split(",") if x.strip().isdigit()}
    return start, end, off


def in_office_hours(started_at: datetime) -> bool:
    """True when a call started inside office hours (Dhaka time, every day; off days are not applied)."""
    o_start, o_end, _ = office_window()
    local = _as_utc(started_at).astimezone(DHAKA_TZ).time()
    return o_start <= local < o_end


def office_seconds(day: date, intervals: Iterable[Iterable[str]]) -> int:
    """Seconds of the given foreground intervals that fall inside office hours on `day`.

    Intervals are clipped to the day, overlaps are merged (never double-counted).
    """
    o_start, o_end, off_days = office_window()
    if day.weekday() in off_days:
        return 0
    day_start = datetime.combine(day, time.min, tzinfo=DHAKA_TZ)
    day_end = day_start + timedelta(days=1)
    win_start = datetime.combine(day, o_start, tzinfo=DHAKA_TZ)
    win_end = datetime.combine(day, o_end, tzinfo=DHAKA_TZ)

    spans: list[tuple[datetime, datetime]] = []
    for pair in intervals:
        try:
            a, b = (_aware(datetime.fromisoformat(str(x))) for x in pair)
        except (ValueError, TypeError):
            continue
        a, b = max(a, day_start), min(b, day_end)
        if b > a:
            spans.append((a, b))
    spans.sort()
    merged: list[list[datetime]] = []
    for a, b in spans:
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    total = 0.0
    for a, b in merged:
        lo, hi = max(a, win_start), min(b, win_end)
        if hi > lo:
            total += (hi - lo).total_seconds()
    return int(total)


class AppActivityService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ── helpers ─────────────────────────────────────────────────────────────
    async def _phone_map(self) -> dict[str, User]:
        """Normalized phone → active staff user (first one wins on duplicates)."""
        users = (await self.db.execute(select(User).where(User.is_active == True).order_by(User.id))).scalars().all()  # noqa: E712
        out: dict[str, User] = {}
        for u in users:
            key = normalize_sim(u.phone)
            if key and key not in out:
                out[key] = u
        return out

    async def _match(self, sim: str) -> Optional[User]:
        return (await self._phone_map()).get(sim)

    async def _touch_device(self, info: AppDeviceInfo, sim: str) -> AppDevice:
        dev = (
            await self.db.execute(select(AppDevice).where(AppDevice.device_id == info.device_id))
        ).scalar_one_or_none()
        now = datetime.now(timezone.utc)
        if dev is None:
            dev = AppDevice(device_id=info.device_id, sim_number=sim, sim_number_raw=info.sim_number)
            self.db.add(dev)
        dev.sim_number = sim
        dev.sim_number_raw = info.sim_number
        if info.app_version is not None:
            dev.app_version = info.app_version
        if info.device_model is not None:
            dev.device_model = info.device_model
        if info.permissions is not None:
            if info.permissions.call_log is not None:
                dev.perm_call_log = info.permissions.call_log
            if info.permissions.usage_access is not None:
                dev.perm_usage_access = info.permissions.usage_access
        dev.last_seen_at = now
        return dev

    # ── app → backend ───────────────────────────────────────────────────────
    async def ping(self, info: AppDeviceInfo, sim: str) -> AppPingResponse:
        dev = await self._touch_device(info, sim)
        await self.db.commit()
        user = await self._match(sim)
        return AppPingResponse(
            matched=user is not None,
            employee_id=user.id if user else None,
            employee_name=user.full_name if user else None,
            server_time=datetime.now(timezone.utc),
            last_call_sync_at=_as_utc(dev.last_call_sync_at),
            last_usage_sync_at=_as_utc(dev.last_usage_sync_at),
        )

    async def sync_calls(self, req: AppCallSyncRequest, sim: str) -> AppCallSyncResponse:
        dev = await self._touch_device(req, sim)
        now = datetime.now(timezone.utc)
        ids = [c.client_id for c in req.calls]
        existing = set(
            (
                await self.db.execute(
                    select(AppCallRecord.client_id).where(
                        AppCallRecord.device_id == req.device_id, AppCallRecord.client_id.in_(ids)
                    )
                )
            ).scalars().all()
        ) if ids else set()

        results: list[RecordResult] = []
        seen: set[str] = set()
        for c in req.calls:
            cid = c.client_id
            ctype = c.type.strip().lower()
            started = _aware(c.started_at).astimezone(timezone.utc)
            reason = None
            if cid in existing or cid in seen:
                results.append(RecordResult(client_id=cid, status="duplicate"))
                continue
            if ctype not in CALL_TYPES:
                reason = "type must be outgoing, incoming, missed or rejected"
            elif started > now + timedelta(minutes=10):
                reason = "started_at is in the future"
            elif started < now - timedelta(days=400):
                reason = "started_at is too old"
            elif c.duration_sec > MAX_CALL_SEC:
                reason = "duration_sec is too long"
            if reason:
                results.append(RecordResult(client_id=cid, status="rejected", reason=reason))
                continue
            seen.add(cid)
            self.db.add(
                AppCallRecord(
                    device_id=req.device_id,
                    client_id=cid,
                    sim_number=sim,
                    phone_number=c.number.strip(),
                    call_type=ctype,
                    started_at=started,
                    duration_sec=c.duration_sec if ctype in ("outgoing", "incoming") else 0,
                )
            )
            results.append(RecordResult(client_id=cid, status="accepted"))

        dev.last_call_sync_at = now
        await self.db.commit()
        user = await self._match(sim)
        count = lambda s: sum(1 for r in results if r.status == s)  # noqa: E731
        return AppCallSyncResponse(
            received=len(req.calls),
            accepted=count("accepted"),
            duplicate=count("duplicate"),
            rejected=count("rejected"),
            results=results,
            employee_name=user.full_name if user else None,
        )

    async def sync_usage(self, req: AppUsageSyncRequest, sim: str) -> AppUsageSyncResponse:
        dev = await self._touch_device(req, sim)
        today = datetime.now(DHAKA_TZ).date()
        rejected: list[str] = []
        saved = 0
        for day in req.days:
            if day.date > today + timedelta(days=1) or day.date < today - timedelta(days=60):
                rejected.append(f"{day.date}: date out of range")
                continue
            current = {
                row.package: row
                for row in (
                    await self.db.execute(
                        select(AppUsageDaily).where(
                            AppUsageDaily.device_id == req.device_id, AppUsageDaily.usage_date == day.date
                        )
                    )
                ).scalars().all()
            }
            for a in day.apps:
                if a.package in EXCLUDED_PACKAGES:
                    continue
                intervals = None
                if a.intervals is not None:
                    pairs = []
                    for pair in a.intervals:
                        if len(pair) != 2:
                            pairs = None
                            break
                        s, e = (_aware(x) for x in pair)
                        if e <= s:
                            pairs = None
                            break
                        pairs.append([s.isoformat(), e.isoformat()])
                    intervals = pairs
                row = current.get(a.package)
                if row is None:
                    row = AppUsageDaily(device_id=req.device_id, usage_date=day.date, package=a.package)
                    self.db.add(row)
                    current[a.package] = row
                row.sim_number = sim
                row.app_name = a.name or row.app_name or a.package
                row.foreground_sec = a.foreground_sec  # latest total for the day replaces the old one
                row.last_used_at = _aware(a.last_used_at).astimezone(timezone.utc) if a.last_used_at else None
                row.intervals = intervals
                saved += 1
        dev.last_usage_sync_at = datetime.now(timezone.utc)
        await self.db.commit()
        user = await self._match(sim)
        return AppUsageSyncResponse(
            days=len(req.days), apps_saved=saved, rejected=rejected, employee_name=user.full_name if user else None
        )

    # ── report ──────────────────────────────────────────────────────────────
    async def report(self, date_from: date, date_to: date, office_only: bool = False) -> AppReportResponse:
        if date_from > date_to:
            date_from, date_to = date_to, date_from
        start, end = _utc_bounds(date_from, date_to)
        phone_map = await self._phone_map()

        calls: dict[str, CallTotals] = defaultdict(CallTotals)
        for sim, ctype, dur, started in (
            await self.db.execute(
                select(
                    AppCallRecord.sim_number, AppCallRecord.call_type, AppCallRecord.duration_sec, AppCallRecord.started_at
                ).where(AppCallRecord.started_at >= start, AppCallRecord.started_at < end)
            )
        ).all():
            if office_only and not in_office_hours(started):
                continue
            t = calls[sim]
            if ctype == "outgoing":
                t.outgoing += 1
                if dur > 0:
                    t.connected += 1
            elif ctype == "incoming":
                t.incoming += 1
            elif ctype == "missed":
                t.missed += 1
            elif ctype == "rejected":
                t.rejected += 1
            if ctype in ("outgoing", "incoming"):
                t.talk_sec += dur or 0

        usage: dict[str, UsageTotals] = defaultdict(lambda: UsageTotals(by_group={g: 0 for g in GROUPS}, office_sec=0, outside_sec=0))
        split_missing: set[str] = set()
        for sim, day, pkg, sec, ivals in (
            await self.db.execute(
                select(
                    AppUsageDaily.sim_number, AppUsageDaily.usage_date, AppUsageDaily.package,
                    AppUsageDaily.foreground_sec, AppUsageDaily.intervals,
                ).where(
                    AppUsageDaily.usage_date >= date_from,
                    AppUsageDaily.usage_date <= date_to,
                    AppUsageDaily.package.notin_(EXCLUDED_PACKAGES),
                )
            )
        ).all():
            u = usage[sim]
            u.total_sec += sec
            u.by_group[app_group(pkg)] += sec
            if ivals is None:
                split_missing.add(sim)
            else:
                office = min(sec, office_seconds(day, ivals))
                u.office_sec += office
                u.outside_sec += sec - office
        for sim in split_missing:
            usage[sim].office_sec = None
            usage[sim].outside_sec = None

        devices: dict[str, list[DeviceStatus]] = defaultdict(list)
        for d in (await self.db.execute(select(AppDevice).order_by(AppDevice.last_seen_at.desc()))).scalars().all():
            devices[d.sim_number].append(
                DeviceStatus(
                    device_id=d.device_id,
                    device_model=d.device_model,
                    app_version=d.app_version,
                    perm_call_log=d.perm_call_log,
                    perm_usage_access=d.perm_usage_access,
                    last_seen_at=_as_utc(d.last_seen_at),
                    last_call_sync_at=_as_utc(d.last_call_sync_at),
                    last_usage_sync_at=_as_utc(d.last_usage_sync_at),
                )
            )

        sims = set(calls) | set(usage) | set(devices)
        rows: list[EmployeeAppRow] = []
        unmatched: list[EmployeeAppRow] = []
        for sim in sims:
            user = phone_map.get(sim)
            devs = devices.get(sim, [])
            row = EmployeeAppRow(
                employee_id=user.id if user else None,
                employee_name=user.full_name if user else "Unknown number",
                sim_number=sim,
                calls=calls.get(sim, CallTotals()),
                usage=usage.get(sim, UsageTotals(by_group={g: 0 for g in GROUPS})),
                devices=devs,
                last_seen_at=max((d.last_seen_at for d in devs if d.last_seen_at), default=None),
            )
            (rows if user else unmatched).append(row)
        rows.sort(key=lambda r: (-r.calls.outgoing, r.employee_name.lower()))
        unmatched.sort(key=lambda r: r.sim_number)

        with_app = {r.employee_id for r in rows}
        staff = (
            await self.db.execute(
                select(User).where(
                    User.is_active == True,  # noqa: E712
                    User.role.notin_([UserRole.ADMIN, UserRole.SUB_ADMIN]),
                ).order_by(User.full_name)
            )
        ).scalars().all()
        no_app = [
            f"{u.full_name} (ID {u.id})" + ("" if normalize_sim(u.phone) else " (no phone number)")
            for u in staff
            if u.id not in with_app
        ]

        o_start, o_end, off = office_window()
        days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        off_txt = ", ".join(days[d] for d in sorted(off) if 0 <= d < 7)
        return AppReportResponse(
            date_from=date_from,
            date_to=date_to,
            groups=GROUPS,
            rows=rows,
            unmatched=unmatched,
            no_app=no_app,
            office_only=office_only,
            office_hours=f"{o_start:%H:%M}–{o_end:%H:%M}" + (f", off: {off_txt}" if off_txt else ""),
        )

    async def delete_sim_data(self, sim: str) -> dict[str, int]:
        """Remove every call, usage row and device registered to this SIM number."""
        counts = {}
        for name, model in (("calls", AppCallRecord), ("usage_rows", AppUsageDaily), ("devices", AppDevice)):
            res = await self.db.execute(delete(model).where(model.sim_number == sim))
            counts[name] = res.rowcount or 0
        await self.db.commit()
        return counts

    async def remove_devices(self, sim: str) -> dict[str, int]:
        """Forget the phone(s) of this SIM so it leaves the report; calls and usage stay.
        If the app is installed again, its next sync registers the phone again."""
        res = await self.db.execute(delete(AppDevice).where(AppDevice.sim_number == sim))
        await self.db.commit()
        return {"devices": res.rowcount or 0}

    async def list_calls(
        self, sim: str, date_from: date, date_to: date, call_type: Optional[str] = None, office_only: bool = False
    ) -> AppCallListResponse:
        if date_from > date_to:
            date_from, date_to = date_to, date_from
        start, end = _utc_bounds(date_from, date_to)
        stmt = (
            select(AppCallRecord)
            .where(AppCallRecord.sim_number == sim, AppCallRecord.started_at >= start, AppCallRecord.started_at < end)
            .order_by(AppCallRecord.started_at.desc(), AppCallRecord.id.desc())
        )
        if not office_only:
            stmt = stmt.limit(MAX_LIST_ROWS + 1)
        if call_type:
            stmt = stmt.where(AppCallRecord.call_type == call_type)
        rows = (await self.db.execute(stmt)).scalars().all()
        if office_only:
            rows = [r for r in rows if in_office_hours(r.started_at)]
        return AppCallListResponse(
            items=[
                AppCallItem(
                    started_at=_as_utc(r.started_at),
                    phone_number=r.phone_number,
                    call_type=r.call_type,
                    duration_sec=r.duration_sec,
                    sim_number=r.sim_number,
                )
                for r in rows[:MAX_LIST_ROWS]
            ],
            truncated=len(rows) > MAX_LIST_ROWS,
        )

    async def list_usage(self, sim: str, date_from: date, date_to: date) -> AppUsageListResponse:
        if date_from > date_to:
            date_from, date_to = date_to, date_from
        rows = (
            await self.db.execute(
                select(AppUsageDaily).where(
                    AppUsageDaily.sim_number == sim,
                    AppUsageDaily.usage_date >= date_from,
                    AppUsageDaily.usage_date <= date_to,
                    AppUsageDaily.package.notin_(EXCLUDED_PACKAGES),
                )
            )
        ).scalars().all()
        agg: dict[str, AppUsageItem] = {}
        no_split: set[str] = set()
        for r in rows:
            it = agg.get(r.package)
            if it is None:
                it = agg[r.package] = AppUsageItem(
                    package=r.package, app_name=r.app_name or r.package, group=app_group(r.package),
                    total_sec=0, office_sec=0, outside_sec=0,
                )
            it.total_sec += r.foreground_sec
            last = _as_utc(r.last_used_at)
            if last and (it.last_used_at is None or last > it.last_used_at):
                it.last_used_at = last
            if r.intervals is None:
                no_split.add(r.package)
            else:
                office = min(r.foreground_sec, office_seconds(r.usage_date, r.intervals))
                it.office_sec += office
                it.outside_sec += r.foreground_sec - office
        for pkg in no_split:
            agg[pkg].office_sec = None
            agg[pkg].outside_sec = None
        items = sorted(agg.values(), key=lambda i: -i.total_sec)
        return AppUsageListResponse(items=items)
