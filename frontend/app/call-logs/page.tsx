"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Phone, PhoneOff, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Skeleton } from "@/components/ui";
import { TrackerEmployeeSelect, useTrackerEmployees } from "@/components/reports/tracker-employee-select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getDhakaToday } from "@/lib/utils";
import type { CallLogListResponse } from "@/types/call-logs";

const TITLE = "Call Logs";
const SUBTITLE = "Every call with the time it took";

const STATUS_STYLE: Record<string, string> = {
  hp: "bg-rose-50 text-rose-700",
  p: "bg-amber-50 text-amber-700",
  fup: "bg-sky-50 text-sky-700",
  ni: "bg-slate-100 text-slate-600",
  nr: "bg-slate-100 text-slate-500",
};

function duration(sec?: number | null): string {
  if (sec === null || sec === undefined) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "short" });

function Status({ s }: { s?: string | null }) {
  if (!s) return <span className="text-slate-300">—</span>;
  return (
    <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_STYLE[s] ?? STATUS_STYLE.ni}`}>
      {s}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:px-4 sm:py-3">
      <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 truncate">{label}</div>
      <div className="text-base sm:text-xl font-bold text-slate-900 mt-0.5 truncate">{value}</div>
    </div>
  );
}

/** Coloured circle used as the "avatar" of a call card on mobile */
const DOT_STYLE: Record<string, string> = {
  hp: "bg-rose-100 text-rose-700",
  p: "bg-amber-100 text-amber-700",
  fup: "bg-sky-100 text-sky-700",
  ni: "bg-slate-100 text-slate-500",
  nr: "bg-slate-100 text-slate-400",
};

/** YYYY-MM-DD shifted by n days */
function shiftDay(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

const longDayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", weekday: "short", day: "2-digit", month: "short" });
const dhakaDayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" });

const inputCls =
  "h-9 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-green-600";

export default function CallLogsPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);
  const employees = useTrackerEmployees();

  // Today's date is read in an effect (not during render) so the page can be prerendered
  const [today, setToday] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<CallLogListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      setData(await api.callLogs.list({ date_from: from, date_to: to, employee_id: employeeId ? Number(employeeId) : undefined }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load call logs.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [from, to, employeeId]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  const rows = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.lead_name.toLowerCase().includes(q) || i.lead_phone.includes(q) || i.caller_name.toLowerCase().includes(q)
    );
  }, [data, search]);

  // Totals follow the search box, so typing a number shows that number's calls & time
  const totals = useMemo(() => {
    const total = rows.reduce((a, r) => a + (r.call_duration_seconds ?? 0), 0);
    return { calls: rows.length, total, avg: rows.length ? Math.round(total / rows.length) : 0 };
  }, [rows]);

  const perEmployee = useMemo(() => {
    const map = new Map<number, { id: number; name: string; calls: number; total: number }>();
    for (const r of rows) {
      const e = map.get(r.caller_id) ?? { id: r.caller_id, name: r.caller_name, calls: 0, total: 0 };
      e.calls += 1;
      e.total += r.call_duration_seconds ?? 0;
      map.set(r.caller_id, e);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [rows]);

  const multiDay = from !== to;

  const quickRanges = useMemo(() => {
    if (!today) return [];
    return [
      { label: "Today", from: today, to: today },
      { label: "Yesterday", from: shiftDay(today, -1), to: shiftDay(today, -1) },
      { label: "Last 7 days", from: shiftDay(today, -6), to: today },
      { label: "This month", from: `${today.slice(0, 7)}-01`, to: today },
    ];
  }, [today]);

  // Mobile list: calls grouped by Dhaka day (newest first, as returned)
  const groups = useMemo(() => {
    const out: { key: string; label: string; total: number; items: typeof rows }[] = [];
    for (const r of rows) {
      const at = new Date(r.called_at);
      const key = dhakaDayKey.format(at);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = { key, label: longDayFmt.format(at), total: 0, items: [] };
        out.push(g);
      }
      g.items.push(r);
      g.total += r.call_duration_seconds ?? 0;
    }
    return out;
  }, [rows]);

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
          <p className="text-sm text-slate-600">Only Administrators and Sub-Administrators can view call logs.</p>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4 pb-10">
        {/* Filters */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:space-y-2">
          {/* Quick ranges */}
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
                    active
                      ? "bg-green-700 border-green-700 text-white"
                      : "bg-white border-slate-300 text-slate-700 active:bg-slate-100"
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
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
            <div className="flex w-full items-center gap-2 sm:w-auto sm:flex-1">
              <div className="relative flex-1 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Lead name or phone"
                  className={`${inputCls} w-full sm:w-48 pl-8`}
                />
              </div>
              <button
                onClick={load}
                disabled={loading}
                aria-label="Refresh"
                className="sm:ml-auto inline-flex h-9 w-9 sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>
        </div>

        {/* Summary */}
        {data && (
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Stat label="Calls" value={String(totals.calls)} />
            <Stat label="Total time" value={duration(totals.total)} />
            <Stat label="Avg / call" value={duration(totals.avg)} />
          </div>
        )}

        {/* Per employee */}
        {data && perEmployee.length > 1 && (
          <div className="sm:hidden overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">By employee</div>
            <ul className="divide-y divide-slate-100">
              {perEmployee.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => setEmployeeId(String(e.id))}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left active:bg-slate-50"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-green-50 text-sm font-bold text-green-700">
                      {e.name.trim().charAt(0).toUpperCase() || "?"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{e.name}</span>
                      <span className="block text-[11px] text-slate-500">
                        {e.calls} calls • avg {duration(e.calls ? Math.round(e.total / e.calls) : 0)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-sm font-bold text-slate-900">{duration(e.total)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data && perEmployee.length > 1 && (
          <div className="hidden sm:block overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5 text-right">Calls</th>
                    <th className="px-4 py-2.5 text-right">Total time</th>
                    <th className="px-4 py-2.5 text-right">Average</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {perEmployee.map((e) => (
                    <tr
                      key={e.id}
                      onClick={() => setEmployeeId(String(e.id))}
                      className="cursor-pointer hover:bg-slate-50"
                      title="Show only this employee's calls"
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-800">{e.name}</td>
                      <td className="px-4 py-2.5 text-right text-slate-700">{e.calls}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">{duration(e.total)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {duration(e.calls ? Math.round(e.total / e.calls) : 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        {/* Table */}
        {loading && !data ? (
          <Skeleton className="h-80 w-full" />
        ) : data ? (
          <>
          {/* Mobile: app-style call cards */}
          <div className="sm:hidden space-y-2">
            {rows.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center">
                <PhoneOff className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-500">No calls found</p>
                <p className="text-xs text-slate-400">Try another date or employee</p>
              </div>
            ) : (
              groups.map((g) => (
                <div key={g.key} className="space-y-2">
                  {multiDay && (
                    <div className="sticky top-0 z-10 -mx-1 bg-slate-50/95 px-1 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 backdrop-blur">
                      {g.label} • {g.items.length} calls • {duration(g.total)}
                    </div>
                  )}
                  <ul className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                    {g.items.map((r) => (
                      <li key={r.id} className="flex gap-3 px-3 py-3">
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${DOT_STYLE[r.to_status] ?? DOT_STYLE.ni}`}
                        >
                          <Phone className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-slate-900">{r.lead_name || r.lead_phone || "—"}</p>
                              {r.lead_phone && (
                                <a href={`tel:${r.lead_phone}`} className="font-mono text-[11px] text-green-700">
                                  {r.lead_phone}
                                </a>
                              )}
                            </div>
                            <div className="shrink-0 text-right">
                              <p className="font-mono text-sm font-bold text-slate-900">{duration(r.call_duration_seconds)}</p>
                              <p className="text-[11px] text-slate-400">{timeFmt.format(new Date(r.called_at))}</p>
                            </div>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <Status s={r.from_status} />
                            <span className="text-slate-300">→</span>
                            <Status s={r.to_status} />
                            <span className="truncate text-slate-500">• {r.caller_name}</span>
                          </div>
                          {r.notes && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{r.notes}</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
            {data.truncated && (
              <p className="px-1 text-[11px] text-amber-700">
                Showing the latest 2,000 calls. Pick a shorter date range or one employee to see the rest.
              </p>
            )}
          </div>

          {/* Desktop: table */}
          <div className="hidden sm:block overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Lead</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Duration</th>
                    <th className="px-4 py-2.5">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                        No calls found.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const at = new Date(r.called_at);
                      return (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                            {multiDay && <span className="mr-1.5 text-slate-400">{dayFmt.format(at)}</span>}
                            {timeFmt.format(at)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-800">{r.caller_name}</td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-800">{r.lead_name || "—"}</div>
                            <div className="font-mono text-[11px] text-slate-400">{r.lead_phone}</div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5">
                            <Status s={r.from_status} />
                            <span className="mx-1 text-slate-300">→</span>
                            <Status s={r.to_status} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                            {duration(r.call_duration_seconds)}
                          </td>
                          <td className="max-w-[260px] truncate px-4 py-2.5 text-slate-500" title={r.notes ?? undefined}>
                            {r.notes || "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {data.truncated && (
              <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-amber-700">
                Showing the latest 2,000 calls. Pick a shorter date range or one employee to see the rest.
              </div>
            )}
          </div>
          </>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
