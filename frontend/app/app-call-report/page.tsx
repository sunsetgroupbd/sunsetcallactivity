"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, PhoneIncoming, PhoneMissed, PhoneOutgoing, Printer, RefreshCw, Search, ShieldAlert, Smartphone, Trash2, X } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Skeleton } from "@/components/ui";
import { TrackerEmployeeSelect, useTrackerEmployees } from "@/components/reports/tracker-employee-select";
import { AppCallPrint, type AppCallPrintJob } from "@/components/reports/app-call-print";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getDhakaToday } from "@/lib/utils";
import type { AppCallItem, AppCallTotals, AppEmployeeRow, AppReportResponse } from "@/types/app-activity";

const TITLE = "App Call Report";
const SUBTITLE = "Calls sent by the Sunset phone app";

function dur(sec?: number | null): string {
  if (sec === null || sec === undefined) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

function shiftDay(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
// Bangladesh time with AM/PM, e.g. "29 Dec, 6:25 PM"
// Dhaka calendar day (YYYY-MM-DD) of a time, for the last-sync filter
const dhakaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(iso));
const dayLabel = (d: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

const when = (iso?: string | null) =>
  iso ? dateTimeFmt.format(new Date(iso)).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase()) : "Never";

const inputCls =
  "h-9 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-green-600";

/** Permission chips: red when the phone reports a permission is off */
function Health({ row }: { row: AppEmployeeRow }) {
  const d = row.devices[0];
  if (!d) return <span className="text-[11px] text-slate-400">No device</span>;
  const off: string[] = [];
  if (d.perm_call_log === false) off.push("Call log off");
  return (
    <div className="flex flex-wrap items-center gap-1">
      {off.length === 0 ? (
        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">OK</span>
      ) : (
        off.map((t) => (
          <span key={t} className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
            {t}
          </span>
        ))
      )}
      <span className="text-[11px] text-slate-500">{when(row.last_seen_at)}</span>
    </div>
  );
}

/** Every call on the phone: outgoing + incoming + missed + rejected */
const totalCalls = (c: AppCallTotals) => c.outgoing + c.incoming + c.missed + (c.rejected ?? 0);

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={`rounded-2xl sm:rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:px-4 sm:py-3 ${className ?? ""}`}>
      <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 truncate">{label}</div>
      <div className="text-base sm:text-xl font-bold text-slate-900 mt-0.5 truncate">{value}</div>
    </div>
  );
}

const CALL_ICON = {
  outgoing: <PhoneOutgoing className="h-3.5 w-3.5 text-green-700" />,
  incoming: <PhoneIncoming className="h-3.5 w-3.5 text-sky-700" />,
  missed: <PhoneMissed className="h-3.5 w-3.5 text-rose-600" />,
  rejected: <PhoneMissed className="h-3.5 w-3.5 text-slate-500" />,
};

export default function AppCallReportPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);
  // Deleting app data is for full Admins only (the API refuses Sub Admins too)
  const canDelete = user?.role === "admin";
  const [deleting, setDeleting] = useState<string | null>(null);
  const employees = useTrackerEmployees();
  const [employeeId, setEmployeeId] = useState("");
  const [printMenu, setPrintMenu] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [printJob, setPrintJob] = useState<AppCallPrintJob | null>(null);
  const endPrint = useCallback(() => setPrintJob(null), []);

  // Today's date is read in an effect (not during render) so the page can be prerendered
  const [today, setToday] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  // "office" = only calls that started 10 AM - 7 PM
  const [hours, setHours] = useState<"all" | "office">("all");
  // Last sync filter: synced on a date, or not synced since a date
  const [syncMode, setSyncMode] = useState<"any" | "on" | "not_since">("any");
  const [syncDate, setSyncDate] = useState("");
  const [data, setData] = useState<AppReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Detail panel for one SIM
  const [selected, setSelected] = useState<AppEmployeeRow | null>(null);
  const [detailCalls, setDetailCalls] = useState<AppCallItem[] | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    const t = getDhakaToday();
    setToday(t);
    setFrom(t);
    setTo(t);
  }, []);

  const load = useCallback(async () => {
    if (!from || !to) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api.appActivity.report({ date_from: from, date_to: to, hours }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load the app report.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [from, to, hours]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  // Reload the call list when the person or the dates change
  useEffect(() => {
    if (!selected || !from || !to) return;
    let cancelled = false;
    setDetailLoading(true);
    api.appActivity
      .calls({ sim_number: selected.sim_number, date_from: from, date_to: to, hours })
      .then((r) => !cancelled && setDetailCalls(r.items))
      .catch(() => !cancelled && setDetailCalls(null))
      .finally(() => !cancelled && setDetailLoading(false));
    return () => {
      cancelled = true;
    };
  }, [selected, from, to, hours]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = data?.rows ?? [];
    let list = employeeId ? all.filter((r) => String(r.employee_id ?? "") === employeeId) : all;
    if (syncMode !== "any" && syncDate) {
      list = list.filter((r) => {
        const d = r.last_seen_at ? dhakaDay(r.last_seen_at) : null;
        return syncMode === "on" ? d === syncDate : !d || d < syncDate;
      });
    }
    return q ? list.filter((r) => r.employee_name.toLowerCase().includes(q) || r.sim_number.includes(q) || String(r.employee_id ?? "") === q.replace(/^#/, "")) : list;
  }, [data, search, employeeId, syncMode, syncDate]);

  // One employee picked: open their call list straight away
  useEffect(() => {
    if (!employeeId) {
      setSelected(null);
      return;
    }
    const row = (data?.rows ?? []).find((r) => String(r.employee_id ?? "") === employeeId) ?? null;
    setDetailCalls(null);
    setSelected(row);
  }, [employeeId, data]);

  const totals = useMemo(() => {
    const t = { total: 0, outgoing: 0, connected: 0, talk: 0, missed: 0, rejected: 0 };
    for (const r of rows) {
      t.total += totalCalls(r.calls);
      t.outgoing += r.calls.outgoing;
      t.connected += r.calls.connected;
      t.talk += r.calls.talk_sec;
      t.missed += r.calls.missed;
      t.rejected += r.calls.rejected ?? 0;
    }
    return t;
  }, [rows]);

  const quickRanges = useMemo(() => {
    if (!today) return [];
    return [
      { label: "Today", from: today, to: today },
      { label: "Yesterday", from: shiftDay(today, -1), to: shiftDay(today, -1) },
      { label: "Last 7 days", from: shiftDay(today, -6), to: today },
      { label: "This month", from: `${today.slice(0, 7)}-01`, to: today },
    ];
  }, [today]);

  const removeApp = async (r: AppEmployeeRow) => {
    const who = r.employee_id ? r.employee_name : `number 0${r.sim_number}`;
    if (
      !window.confirm(
        `Remove the app of ${who} from this report?\n\nUse this when the app was uninstalled. Old calls are kept. When the app is installed again, ${who} comes back after the first sync.`
      )
    )
      return;
    setDeleting(r.sim_number);
    setError(null);
    try {
      await api.appActivity.removeDevice(r.sim_number);
      if (selected?.sim_number === r.sim_number) setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to remove the app.");
    } finally {
      setDeleting(null);
    }
  };

  const removeData = async (r: AppEmployeeRow) => {
    const who = r.employee_id ? r.employee_name : `number 0${r.sim_number}`;
    if (
      !window.confirm(
        `Delete ALL app data of ${who} (every date: calls and phone status)?\n\nThis cannot be undone. If the app is still installed, new data will appear after its next sync.`
      )
    )
      return;
    setDeleting(r.sim_number);
    setError(null);
    try {
      await api.appActivity.deleteData(r.sim_number);
      if (selected?.sim_number === r.sim_number) setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete app data.");
    } finally {
      setDeleting(null);
    }
  };

  // Print what is on screen (same dates, employee and search); with calls = every call of each person
  const startPrint = async (withCalls: boolean) => {
    setPrintMenu(false);
    if (rows.length === 0) return;
    setPreparing(true);
    setError(null);
    try {
      let calls: Record<string, AppCallItem[]> | null = null;
      const truncated: string[] = [];
      if (withCalls) {
        calls = {};
        const queue = [...rows];
        // a few at a time so a big team does not flood the server
        const worker = async () => {
          for (let r = queue.shift(); r; r = queue.shift()) {
            const res = await api.appActivity.calls({ sim_number: r.sim_number, date_from: from, date_to: to, hours });
            calls![r.sim_number] = res.items;
            if (res.truncated) truncated.push(r.sim_number);
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
      }
      setPrintJob({
        id: Date.now(),
        from,
        to,
        hours,
        syncNote:
          syncMode !== "any" && syncDate
            ? `${syncMode === "on" ? "on" : "not since"} ${dayLabel(syncDate)}`
            : undefined,
        who: employeeId ? `${rows[0].employee_name}${rows[0].employee_id ? ` (ID ${rows[0].employee_id})` : ""}` : "All Employees",
        rows,
        calls,
        truncated,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the calls to print.");
    } finally {
      setPreparing(false);
    }
  };

  const open = (r: AppEmployeeRow) => {
    setDetailCalls(null);
    setSelected((cur) => (cur?.sim_number === r.sim_number ? null : r));
  };

  if (authLoading || !user) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <Skeleton className="h-96 w-full" />
      </DashboardLayout>
    );
  }

  if (!canAccess) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <div className="mx-auto max-w-md py-16 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-600 mb-3" />
          <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
          <p className="text-sm text-slate-600">Only Administrators and Sub-Administrators can view this report.</p>
        </div>
      </DashboardLayout>
    );
  }

  const detail = selected && (
    <div className="rounded-2xl sm:rounded-xl border border-green-200 bg-white">
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-bold text-slate-900">
            {selected.employee_name}
            {selected.employee_id ? <span className="ml-1.5 text-xs font-semibold text-slate-500">ID {selected.employee_id}</span> : null}
          </div>
          <div className="text-[11px] text-slate-500">
            SIM …{selected.sim_number.slice(-6)}
            {selected.devices[0]?.device_model ? ` · ${selected.devices[0].device_model}` : ""}
            {selected.devices[0]?.app_version ? ` · app ${selected.devices[0].app_version}` : ""}
          </div>
        </div>
        {canDelete && selected.devices.length > 0 && (
          <button
            type="button"
            onClick={() => removeApp(selected)}
            disabled={deleting === selected.sim_number}
            title="App uninstalled: take this phone off the report. Old calls are kept."
            className="inline-flex items-center gap-1 rounded-md border border-amber-200 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50"
          >
            <Smartphone className="h-3.5 w-3.5" />
            {deleting === selected.sim_number ? "Removing…" : "Remove app"}
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            onClick={() => removeData(selected)}
            disabled={deleting === selected.sim_number}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting === selected.sim_number ? "Deleting…" : "Delete data"}
          </button>
        )}
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
          aria-label="Close details"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {detailLoading ? (
        <div className="p-3">
          <Skeleton className="h-24 w-full" />
        </div>
      ) : !detailCalls || detailCalls.length === 0 ? (
        <div className="px-3 py-8 text-center text-xs text-slate-400">No calls in this period.</div>
      ) : (
        <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
          {detailCalls.map((c, i) => (
            <li key={`${c.started_at}-${i}`} className="flex items-center gap-2.5 px-3 py-2 text-xs">
              {CALL_ICON[c.call_type]}
              <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{c.phone_number || "Hidden number"}</span>
              <span className="shrink-0 text-slate-500">{when(c.started_at)}</span>
              <span className="w-16 shrink-0 text-right font-semibold tabular-nums text-slate-800">
                {c.call_type === "outgoing" || c.call_type === "incoming" ? dur(c.duration_sec) : c.call_type}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4 pb-10">
        {/* Filters */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:space-y-2">
          <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-0.5">
            {quickRanges.map((q) => {
              const active = from === q.from && to === q.to;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => {
                    setFrom(q.from);
                    setTo(q.to);
                  }}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                    active ? "bg-green-700 border-green-700 text-white" : "bg-white border-slate-300 text-slate-700 active:bg-slate-100"
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>

          {/* Which calls count: the whole day, or office hours only */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500">Calls:</span>
            {(
              [
                { key: "all", label: "24 hours" },
                { key: "office", label: "10 AM – 7 PM" },
              ] as const
            ).map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setHours(o.key)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                  hours === o.key ? "bg-slate-900 border-slate-900 text-white" : "bg-white border-slate-300 text-slate-700 active:bg-slate-100"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>

          {/* Last sync filter: who synced on a day, or whose phone has not synced since a day */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500">Last sync:</span>
            <select
              value={syncMode}
              onChange={(e) => {
                const v = e.target.value as "any" | "on" | "not_since";
                setSyncMode(v);
                if (v !== "any" && !syncDate) setSyncDate(today);
              }}
              className={inputCls}
            >
              <option value="any">Any time</option>
              <option value="on">On date</option>
              <option value="not_since">Not since date</option>
            </select>
            {syncMode !== "any" && (
              <input
                type="date"
                value={syncDate}
                max={today || undefined}
                onChange={(e) => setSyncDate(e.target.value)}
                className={inputCls}
                aria-label="Last sync date"
              />
            )}
            {syncMode !== "any" && (
              <span className="text-[11px] text-slate-500">
                {syncMode === "on" ? "Phones that last synced on this day" : "Phones with no sync on or after this day"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 w-full sm:flex sm:w-auto">
              <input
                type="date"
                value={from}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  setFrom(v);
                  if (!to || to < v) setTo(v);
                }}
                className={`${inputCls} w-full`}
                aria-label="From date"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={to}
                min={from}
                onChange={(e) => e.target.value && setTo(e.target.value)}
                className={`${inputCls} w-full`}
                aria-label="To date"
              />
            </div>
            <TrackerEmployeeSelect employees={employees} value={employeeId} onChange={setEmployeeId} allowAll />
            <div className="relative flex-1 min-w-[160px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ID or number"
                className={`${inputCls} w-full pl-8`}
              />
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setPrintMenu((v) => !v)}
                disabled={preparing || rows.length === 0}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                {preparing ? "Preparing…" : "Print"}
              </button>
              {printMenu && (
                <div className="absolute right-0 z-20 mt-1 w-52 overflow-hidden rounded-lg border border-slate-200 bg-white text-xs shadow-lg">
                  <button type="button" onClick={() => startPrint(false)} className="block w-full px-3 py-2.5 text-left hover:bg-slate-50">
                    <span className="font-semibold text-slate-900">Summary</span>
                    <span className="block text-[11px] text-slate-500">One line per employee</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startPrint(true)}
                    className="block w-full border-t border-slate-100 px-3 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className="font-semibold text-slate-900">Summary + all calls</span>
                    <span className="block text-[11px] text-slate-500">Every call of each employee</span>
                  </button>
                </div>
              )}
            </div>
          </div>

        </div>

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        {/* Summary */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3">
          <Stat label="Total calls" value={String(totals.total)} />
          <Stat label="Outgoing calls" value={String(totals.outgoing)} />
          <Stat label="Connected" value={String(totals.connected)} />
          <Stat label="Talk time" value={dur(totals.talk)} />
          <Stat label="Missed" value={String(totals.missed)} />
          <Stat label="Rejected" value={String(totals.rejected)} />
        </div>

        {loading && !data ? (
          <Skeleton className="h-64 w-full" />
        ) : rows.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center">
            <Smartphone className="mx-auto mb-2 h-8 w-8 text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">
              {employeeId ? "No data from this employee's phone for this period" : "No data from the app for this period"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {employeeId
                ? "Check that the Sunset app is on their company phone and their SIM number is in the Phone field on the Employees page."
                : "Data appears after the Sunset app on a company phone syncs."}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <ul className="sm:hidden space-y-2">
              {rows.map((r, i) => (
                <li key={r.sim_number}>
                  <button
                    type="button"
                    onClick={() => open(r)}
                    className={`w-full rounded-2xl border bg-white p-3 text-left ${
                      selected?.sim_number === r.sim_number ? "border-green-400" : "border-slate-200"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-slate-900">
                        <span className="mr-1.5 tabular-nums text-slate-400">{i + 1}.</span>
                        {r.employee_name}
                        {r.employee_id ? <span className="ml-1.5 text-[11px] font-semibold text-slate-500">ID {r.employee_id}</span> : null}
                      </span>
                      <span className="shrink-0 text-sm font-bold text-green-800">
                        {dur(r.calls.talk_sec)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      <b className="text-slate-900">{totalCalls(r.calls)} total</b> · {r.calls.outgoing} out · {r.calls.connected} connected · {r.calls.incoming} in · {r.calls.missed} missed · {r.calls.rejected ?? 0} rejected
                    </div>
                    <div className="mt-1.5">
                      <Health row={r} />
                    </div>
                  </button>
                  {selected?.sim_number === r.sim_number && <div className="mt-2">{detail}</div>}
                </li>
              ))}
            </ul>

            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="w-10 px-3 py-2 text-right">#</th>
                    <th className="px-3 py-2 text-left">ID</th>
                    <th className="px-3 py-2 text-left">Employee</th>
                    <th className="px-3 py-2 text-right">Total calls</th>
                    <th className="px-3 py-2 text-right">Outgoing</th>
                    <th className="px-3 py-2 text-right">Connected</th>
                    <th className="px-3 py-2 text-right">Incoming</th>
                    <th className="px-3 py-2 text-right">Missed</th>
                    <th className="px-3 py-2 text-right">Rejected</th>
                    <th className="px-3 py-2 text-right">Talk time</th>
                    <th className="px-3 py-2 text-left">Phone status · last sync</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r, i) => {
                    const active = selected?.sim_number === r.sim_number;
                    return (
                      <tr
                        key={r.sim_number}
                        onClick={() => open(r)}
                        className={`cursor-pointer ${active ? "bg-green-50" : "hover:bg-slate-50"}`}
                      >
                        <td className="px-3 py-2 text-right tabular-nums text-slate-400">{i + 1}</td>
                        <td className="px-3 py-2 tabular-nums text-slate-500">{r.employee_id ?? "—"}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{r.employee_name}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">{totalCalls(r.calls)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.outgoing}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.connected}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.incoming}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.missed}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.calls.rejected ?? 0}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">{dur(r.calls.talk_sec)}</td>
                        <td className="px-3 py-2">
                          <Health row={r} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {selected && <div className="hidden sm:block">{detail}</div>}
          </>
        )}

        {/* Numbers that match no employee */}
        {data && !employeeId && data.unmatched.length > 0 && (
          <div className="rounded-2xl sm:rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
              <AlertTriangle className="h-4 w-4" />
              SIM numbers that match no employee ({data.unmatched.length})
            </div>
            <p className="mt-0.5 text-[11px] text-amber-800">
              Not counted for anyone. Put this number in the employee&apos;s Phone field (Employees page) and their data will
              show above.
            </p>
            <ul className="mt-2 space-y-1">
              {data.unmatched.map((u) => (
                <li key={u.sim_number} className="flex flex-wrap items-center gap-x-3 text-xs text-slate-700">
                  <span className="font-bold tabular-nums">0{u.sim_number}</span>
                  <span>
                    {u.calls.outgoing + u.calls.incoming} calls
                  </span>
                  <span className="text-slate-500">last seen {when(u.last_seen_at)}</span>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => removeData(u)}
                      disabled={deleting === u.sim_number}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      {deleting === u.sim_number ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Staff who have not synced yet */}
        {data && !employeeId && data.no_app.length > 0 && (
          <details className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-3">
            <summary className="cursor-pointer select-none text-xs font-semibold text-slate-700">
              No data from the app yet ({data.no_app.length})
            </summary>
            <ol className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 max-h-96 overflow-y-auto">
              {data.no_app.map((entry, i) => {
                // "Name (ID 16)" with " (no phone number)" when the Phone field is empty
                const noPhone = entry.endsWith(" (no phone number)");
                const base = noPhone ? entry.slice(0, -" (no phone number)".length) : entry;
                const m = base.match(/^(.*) \(ID (\d+)\)$/);
                const name = m ? m[1] : base;
                return (
                  <li key={`${entry}-${i}`} className="flex items-center gap-3 px-3 py-1.5 text-xs">
                    <span className="w-6 shrink-0 text-right tabular-nums text-slate-400">{i + 1}.</span>
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{name}</span>
                    {m && <span className="shrink-0 tabular-nums text-slate-500">ID {m[2]}</span>}
                    {noPhone && (
                      <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        No phone number
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </details>
        )}
      </div>
      {printJob && <AppCallPrint key={printJob.id} job={printJob} onDone={endPrint} />}
    </DashboardLayout>
  );
}
