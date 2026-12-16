"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Search, X } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Skeleton } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn, formatReadableDate, getDhakaToday } from "@/lib/utils";
import { PURPOSE_LABEL, SOURCE_LABEL, TYPE_META, durationLabel } from "@/components/meetings/meeting-options";
import type { EmployeeMeetingRow, MeetingDetail, MeetingReportResponse } from "@/types/meeting-report";

const TITLE = "Meeting Report";
const SUBTITLE = "Customer meetings, clients, guests, EMI / TB / New Share and cancels by executive";

const inputCls =
  "h-9 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-green-600";

function shiftDay(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

type Range = "today" | "yesterday" | "7d" | "month" | "last_month" | "custom";
const RANGES: { key: Range; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "Last 7 days" },
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
];

function rangeDates(key: Range, today: string): [string, string] {
  switch (key) {
    case "yesterday":
      return [shiftDay(today, -1), shiftDay(today, -1)];
    case "7d":
      return [shiftDay(today, -6), today];
    case "month":
      return [monthStart(today), today];
    case "last_month": {
      const end = shiftDay(monthStart(today), -1);
      return [monthStart(end), end];
    }
    default:
      return [today, today];
  }
}

type DetailFilter = "all" | "indoor" | "outdoor" | "other" | "cancelled";
const DETAIL_FILTERS: { key: DetailFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "indoor", label: "Indoor" },
  { key: "outdoor", label: "Outdoor" },
  { key: "other", label: "Team · MG · Fair" },
  { key: "cancelled", label: "Cancelled" },
];

function matches(m: MeetingDetail, f: DetailFilter): boolean {
  const cancelled = m.status === "cancelled";
  if (f === "cancelled") return cancelled;
  if (f === "all") return true;
  if (cancelled) return false;
  if (f === "indoor") return m.visit_type === "indoor";
  if (f === "outdoor") return m.visit_type === "client_site" || m.visit_type === "outdoor";
  return ["team", "mg", "fair"].includes(m.visit_type);
}

function headcount(m: MeetingDetail): string {
  if (m.visit_type !== "indoor") return "—";
  const parts = [`${m.clients ?? 0}C`, `${m.guests ?? 0}G`];
  const extra = (m.extra_clients ?? 0) + (m.extra_guests ?? 0);
  return parts.join(" · ") + (extra ? ` (+${m.extra_clients ?? 0}C ${m.extra_guests ?? 0}G)` : "");
}

function downloadCsv(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const body = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + body], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Stat({ label, value, sub, tone = "text-slate-900" }: { label: string; value: React.ReactNode; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={cn("mt-0.5 text-xl font-bold tabular-nums", tone)}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

export default function MeetingReportPage() {
  const { isAdmin, isSubAdmin, loading: authLoading } = useAuth();
  const allowed = isAdmin || isSubAdmin;

  const [today, setToday] = useState("");
  const [range, setRange] = useState<Range>("today");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [data, setData] = useState<MeetingReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<EmployeeMeetingRow | null>(null);
  const [filter, setFilter] = useState<DetailFilter>("all");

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
      setData(await api.meetings.report({ date_from: from, date_to: to }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);

  const pickRange = (key: Range) => {
    setRange(key);
    if (key !== "custom" && today) {
      const [f, t] = rangeDates(key, today);
      setFrom(f);
      setTo(t);
    }
  };

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data?.rows ?? [];
    return q ? list.filter((r) => r.employee_name.toLowerCase().includes(q) || String(r.employee_id) === q) : list;
  }, [data, search]);

  const meetings = useMemo(
    () => (data?.meetings ?? []).filter((m) => (!selected || m.employee_id === selected.employee_id) && matches(m, filter)),
    [data, selected, filter]
  );

  const t = selected ?? data?.totals;
  const periodLabel = from && to ? (from === to ? formatReadableDate(from) : `${formatReadableDate(from)} – ${formatReadableDate(to)}`) : "";

  const exportSummary = () => {
    if (!data) return;
    downloadCsv(
      `meeting_summary_${from}_${to}.csv`,
      ["Employee ID", "Executive", "Meetings", "Indoor", "Outdoor", "Fair", "Team", "MG", "Minutes", "Customers met",
        "New customer meetings", "Onboarded meetings", "EMI", "TB", "New Share", "Outdoor visit", "Payment collection", "Clients", "Guests", "Extra clients",
        "Extra guests", "Cancelled"],
      data.rows.map((r) => [
        r.employee_id, r.employee_name, r.meetings, r.indoor, r.outdoor, r.fair, r.team, r.mg, r.minutes, r.customers,
        r.new_customer_meetings, r.onboarded_meetings, r.emi, r.tb, r.new_share, r.visit, r.payment_collection, r.clients, r.guests, r.extra_clients,
        r.extra_guests, r.cancelled,
      ])
    );
  };

  const exportMeetings = () => {
    downloadCsv(
      `meetings_${selected ? `${selected.employee_id}_` : ""}${from}_${to}.csv`,
      ["Date", "Employee ID", "Executive", "Type", "Status", "Customer", "Phone", "Category", "Stage", "Onboarded",
        "Purpose", "Start", "End", "Minutes", "Clients", "Guests", "Extra clients", "Extra guests", "Cancel reason"],
      meetings.map((m) => [
        m.visit_date, m.employee_id, m.employee_name, TYPE_META[m.visit_type]?.label ?? m.visit_type, m.status,
        m.customer_name ?? m.title, m.customer_phone, m.customer_source ? SOURCE_LABEL[m.customer_source] ?? m.customer_source : "",
        m.customer_status?.toUpperCase(), m.onboarded == null ? "" : m.onboarded ? "Yes" : "No",
        m.purpose ? PURPOSE_LABEL[m.purpose] : "", m.start, m.end, m.minutes, m.clients, m.guests, m.extra_clients,
        m.extra_guests, m.cancel_reason,
      ])
    );
  };

  if (!authLoading && !allowed) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
          Only admin and sub admin can open this report.
        </p>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4">
        {/* ── Period ─────────────────────────────────────────────────────── */}
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 scrollbar-none">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => pickRange(r.key)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold cursor-pointer",
                  range === r.key ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-200 bg-white text-slate-700"
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={from} max={to || undefined} onChange={(e) => { setRange("custom"); setFrom(e.target.value); }} className={inputCls} />
            <span className="text-xs text-slate-400">to</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => { setRange("custom"); setTo(e.target.value); }} className={inputCls} />
            <button type="button" onClick={load} className="flex h-9 items-center gap-1 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 cursor-pointer" title="Refresh">
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            </button>
            <div className="flex-1" />
            <button type="button" onClick={exportSummary} disabled={!data?.rows.length} className="flex h-9 items-center gap-1 rounded-md bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-40 cursor-pointer">
              <Download className="h-3.5 w-3.5" /> Summary CSV
            </button>
          </div>
        </div>

        {error && <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}

        {/* ── Totals (all, or the selected executive) ─────────────────────── */}
        {loading && !data ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
          </div>
        ) : (
          t && (
            <>
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-xs font-bold text-slate-700">
                  {selected ? selected.employee_name : "All executives"} · {periodLabel}
                </span>
                {selected && (
                  <button type="button" onClick={() => setSelected(null)} className="flex items-center gap-1 text-xs font-bold text-emerald-700 cursor-pointer">
                    <X className="h-3.5 w-3.5" /> Show all
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Meetings" value={t.meetings} sub={durationLabel(t.minutes)} />
                <Stat label="Indoor / Outdoor" value={`${t.indoor} / ${t.outdoor}`} sub={`Team ${t.team} · MG ${t.mg} · Fair ${t.fair}`} />
                <Stat label="Customers met" value={t.customers} sub={`${t.new_customer_meetings} new · ${t.onboarded_meetings} onboarded meetings`} />
                <Stat label="Cancelled" value={t.cancelled} tone={t.cancelled ? "text-rose-700" : "text-slate-900"} />
                <Stat label="Clients came" value={t.clients} sub={t.extra_clients ? `incl. ${t.extra_clients} extra` : "Indoor"} tone="text-emerald-800" />
                <Stat label="Guests came" value={t.guests} sub={t.extra_guests ? `incl. ${t.extra_guests} extra` : "Indoor"} tone="text-emerald-800" />
                <Stat label="EMI / TB" value={`${t.emi} / ${t.tb}`} sub="Onboarded customers" tone="text-indigo-800" />
                <Stat label="New Share" value={t.new_share} sub="Onboarded customers" tone="text-indigo-800" />
                <Stat label="Outdoor: Visit" value={t.visit} sub="All outdoor customer visits" tone="text-blue-800" />
                <Stat label="Payment Collection" value={t.payment_collection} sub="Outdoor, onboarded customers" tone="text-blue-800" />
              </div>
            </>
          )
        )}

        {/* ── Per executive ───────────────────────────────────────────────── */}
        <section className="rounded-2xl border border-slate-200 bg-white">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">By executive ({rows.length})</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or ID" className={cn(inputCls, "w-48 pl-8")} />
            </div>
          </header>
          {rows.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500">{loading ? "Loading…" : "No meetings in this period."}</p>
          ) : (
            <>
              {/* mobile */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {rows.map((r) => (
                  <li key={r.employee_id}>
                    <button
                      type="button"
                      onClick={() => setSelected(selected?.employee_id === r.employee_id ? null : r)}
                      className={cn("w-full px-3 py-2.5 text-left cursor-pointer", selected?.employee_id === r.employee_id && "bg-emerald-50")}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-bold text-slate-900">
                          {r.employee_name} <span className="text-[11px] font-semibold text-slate-500">ID {r.employee_id}</span>
                        </span>
                        <span className="shrink-0 text-sm font-bold text-emerald-800">{r.meetings}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-600">
                        In {r.indoor} · Out {r.outdoor} · {r.clients} clients · {r.guests} guests · EMI {r.emi} · TB {r.tb} · NS {r.new_share} · Collection {r.payment_collection}
                        {r.cancelled ? ` · ${r.cancelled} cancelled` : ""}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              {/* desktop */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">ID</th>
                      <th className="px-3 py-2 text-left">Executive</th>
                      {["Meetings", "Indoor", "Outdoor", "Team", "MG", "Fair", "Time", "Customers", "Clients", "Guests", "EMI", "TB", "New Share", "Collection", "Cancelled"].map((h) => (
                        <th key={h} className="px-3 py-2 text-right">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => {
                      const on = selected?.employee_id === r.employee_id;
                      return (
                        <tr key={r.employee_id} onClick={() => setSelected(on ? null : r)} className={cn("cursor-pointer", on ? "bg-emerald-50" : "hover:bg-slate-50")}>
                          <td className="px-3 py-2 tabular-nums text-slate-500">{r.employee_id}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900">{r.employee_name}</td>
                          {[r.meetings, r.indoor, r.outdoor, r.team, r.mg, r.fair].map((v, i) => (
                            <td key={i} className={cn("px-3 py-2 text-right tabular-nums", i === 0 && "font-bold text-slate-900")}>{v}</td>
                          ))}
                          <td className="px-3 py-2 text-right tabular-nums">{durationLabel(r.minutes)}</td>
                          {[r.customers, r.clients, r.guests, r.emi, r.tb, r.new_share, r.payment_collection].map((v, i) => (
                            <td key={i} className="px-3 py-2 text-right tabular-nums">{v}</td>
                          ))}
                          <td className={cn("px-3 py-2 text-right tabular-nums", r.cancelled > 0 && "font-bold text-rose-700")}>{r.cancelled}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* ── Meeting by meeting ──────────────────────────────────────────── */}
        <section className="rounded-2xl border border-slate-200 bg-white">
          <header className="space-y-2 border-b border-slate-100 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Meetings{selected ? ` · ${selected.employee_name}` : ""} ({meetings.length})
              </span>
              <button type="button" onClick={exportMeetings} disabled={!meetings.length} className="flex h-8 items-center gap-1 rounded-md border border-slate-300 px-2.5 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer">
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 scrollbar-none">
              {DETAIL_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold cursor-pointer",
                    filter === f.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </header>
          {meetings.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500">No meetings to show.</p>
          ) : (
            <>
              <ul className="divide-y divide-slate-100 md:hidden">
                {meetings.map((m) => {
                  const cancelled = m.status === "cancelled";
                  return (
                    <li key={m.id} className={cn("px-3 py-2.5", cancelled && "opacity-60")}>
                      <div className="flex items-center gap-1.5">
                        <span className={cn("truncate text-sm font-bold text-slate-900", cancelled && "line-through")}>{m.customer_name ?? m.title ?? TYPE_META[m.visit_type]?.label}</span>
                        <span className={cn("shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold", TYPE_META[m.visit_type]?.tone)}>{TYPE_META[m.visit_type]?.short ?? m.visit_type}</span>
                        {m.purpose && <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-px text-[10px] font-bold text-indigo-800">{PURPOSE_LABEL[m.purpose]}</span>}
                        {cancelled && <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-px text-[10px] font-bold text-rose-700">Cancelled</span>}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {formatReadableDate(m.visit_date)} · {m.start ?? "—"}–{m.end ?? "—"} · {m.employee_name}
                        {m.visit_type === "indoor" ? ` · ${headcount(m)}` : ""}
                        {cancelled && m.cancel_reason ? ` · ${m.cancel_reason}` : ""}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <tr>
                      {["Date", "Time", "Executive", "Type", "Customer", "Category", "Stage", "Purpose", "Clients · Guests", "Status"].map((h) => (
                        <th key={h} className="px-3 py-2 text-left">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {meetings.map((m) => {
                      const cancelled = m.status === "cancelled";
                      return (
                        <tr key={m.id} className={cn(cancelled && "text-slate-400")}>
                          <td className="whitespace-nowrap px-3 py-2">{formatReadableDate(m.visit_date)}</td>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums">{m.start ?? "—"}–{m.end ?? "—"} <span className="text-slate-400">({durationLabel(m.minutes)})</span></td>
                          <td className="px-3 py-2">{m.employee_name}</td>
                          <td className="px-3 py-2">
                            <span className={cn("rounded-full px-1.5 py-px text-[10px] font-bold", TYPE_META[m.visit_type]?.tone)}>{TYPE_META[m.visit_type]?.short ?? m.visit_type}</span>
                          </td>
                          <td className={cn("px-3 py-2 font-semibold", cancelled ? "line-through" : "text-slate-900")}>
                            {m.customer_name ?? m.title ?? "—"}
                            {m.customer_phone && <span className="block text-[10px] font-normal text-slate-500">{m.customer_phone}</span>}
                          </td>
                          <td className="px-3 py-2">{m.customer_source ? SOURCE_LABEL[m.customer_source] ?? m.customer_source : "—"}</td>
                          <td className="px-3 py-2 uppercase">{m.onboarded ? "Onboarded" : m.customer_status ?? "—"}</td>
                          <td className="px-3 py-2">{m.purpose ? PURPOSE_LABEL[m.purpose] : "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums">{headcount(m)}</td>
                          <td className="px-3 py-2">
                            {cancelled ? (
                              <span className="font-semibold text-rose-700">Cancelled{m.cancel_reason ? ` · ${m.cancel_reason}` : ""}</span>
                            ) : m.status === "in_progress" ? (
                              <span className="text-amber-700">No end time</span>
                            ) : (
                              <span className="text-emerald-700">Done</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {data?.meetings_truncated && (
            <p className="border-t border-slate-100 px-3 py-2 text-center text-[11px] text-slate-500">
              Showing the latest 3,000 meetings. Pick a shorter period to see all.
            </p>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
