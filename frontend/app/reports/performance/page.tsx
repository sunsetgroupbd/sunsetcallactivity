"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Award,
  Banknote,
  ClipboardEdit,
  FileSpreadsheet,
  Filter,
  Layers,
  Printer,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Skeleton, TakaIcon } from "@/components/ui";
import { MonthlyTrackerScreen, fmtTaka } from "@/components/reports/monthly-tracker-screen";
import {
  TrackerEmployeeSelect,
  currentDhakaMonth,
  useTrackerEmployees,
} from "@/components/reports/tracker-employee-select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getDhakaToday } from "@/lib/utils";
import type { MonthlyTrackerResponse } from "@/types/monthly-tracker";

const TITLE = "Performance Report";

const periodInputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 font-medium focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600 shadow-2xs";

/** Last day (YYYY-MM-DD) of the month that contains d */
function monthEnd(d: string): string {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  return `${d.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
const SUBTITLE = "Employee scorecard, weekly activities & probable collection plan";

function KpiCard({
  icon,
  label,
  value,
  hint,
  tone = "slate",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  tone?: "slate" | "emerald" | "purple" | "sky" | "amber" | "featured";
}) {
  const t = {
    slate: { box: "border-slate-200 bg-white", head: "text-slate-500", icon: "bg-slate-100 text-slate-700", val: "text-slate-900" },
    emerald: { box: "border-slate-200 bg-white", head: "text-emerald-700", icon: "bg-emerald-50 text-emerald-700", val: "text-emerald-700" },
    purple: { box: "border-slate-200 bg-white", head: "text-purple-700", icon: "bg-purple-50 text-purple-700", val: "text-purple-700" },
    sky: { box: "border-slate-200 bg-white", head: "text-sky-700", icon: "bg-sky-50 text-sky-700", val: "text-sky-700" },
    amber: { box: "border-amber-200 bg-amber-50/40", head: "text-amber-700", icon: "bg-amber-100 text-amber-700", val: "text-amber-800" },
    featured: { box: "border-emerald-300 bg-emerald-50/40", head: "text-emerald-800", icon: "bg-emerald-100 text-emerald-800", val: "text-emerald-800" },
  }[tone];
  return (
    <div className={`rounded-xl border p-4 shadow-sm hover:shadow-md transition ${t.box}`}>
      <div className={`flex items-center gap-1.5 text-xs font-semibold mb-1.5 ${t.head}`}>
        <div className={`p-1 rounded-md ${t.icon}`}>{icon}</div>
        <span>{label}</span>
      </div>
      <div className={`text-lg sm:text-xl font-bold ${t.val}`}>{value}</div>
      <div className="text-[11px] text-slate-500 mt-1 font-medium">{hint}</div>
    </div>
  );
}

export default function PerformanceReportPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);

  const employees = useTrackerEmployees();
  const [month, setMonth] = useState("");
  // Period: whole month, one day, or a date range inside one month
  const [mode, setMode] = useState<"month" | "day" | "range">("month");
  const [day, setDay] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [data, setData] = useState<MonthlyTrackerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("month");
    const mm = m && /^\d{4}-\d{2}$/.test(m) ? m : currentDhakaMonth();
    setMonth(mm);
    setEmployeeId(params.get("employee_id") || "");
    const today = getDhakaToday();
    const df = params.get("date_from");
    const dt = params.get("date_to");
    const isDate = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    if (isDate(df) && isDate(dt)) {
      if (df === dt) {
        setMode("day");
        setDay(df as string);
      } else {
        setMode("range");
      }
      setRangeFrom(df as string);
      setRangeTo(dt as string);
      if (df !== dt) setDay(today);
    } else {
      setDay(today);
      setRangeFrom(`${today.slice(0, 7)}-01`);
      setRangeTo(today);
    }
  }, []);

  // Dates sent to the API (none = whole month)
  const periodFrom = mode === "day" ? day : mode === "range" ? rangeFrom : "";
  const periodTo = mode === "day" ? day : mode === "range" ? rangeTo : "";
  const periodQuery = periodFrom && periodTo ? `&date_from=${periodFrom}&date_to=${periodTo}` : "";

  const load = useCallback(async () => {
    if (!month) return;
    setLoading(true);
    setError(null);
    try {
      setData(
        await api.monthlyTracker.get(month, employeeId ? Number(employeeId) : undefined, {
          date_from: periodFrom || undefined,
          date_to: periodTo || undefined,
        })
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load the performance report.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [month, employeeId, periodFrom, periodTo]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  const totals = useMemo(() => {
    const z = { target: 0, ns: 0, tb: 0, emi: 0, expected: 0, unpaid: 0, marking: 0 };
    if (!data || data.trackers.length === 0) return z;
    for (const t of data.trackers) {
      const cur = t.period_row ?? t.monthly_rows[t.monthly_rows.length - 1];
      z.target += t.period_row ? t.period_row.tg : t.header.monthly_target;
      z.ns += cur?.new_sales ?? 0;
      z.tb += cur?.tb ?? 0;
      z.emi += cur?.emi ?? 0;
      z.expected += t.plan_totals.expected;
      z.unpaid += t.plan_totals.unpaid;
      z.marking += t.scores.marking;
    }
    z.marking = z.marking / data.trackers.length;
    return z;
  }, [data]);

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
        <div className="mx-auto max-w-md py-16 px-4 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 mb-4 shadow-2xs">
            <ShieldAlert className="h-8 w-8" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">Access Restricted</h1>
          <p className="text-sm text-slate-600">
            The <strong>Performance Report</strong> is restricted to Administrators and Sub-Administrators only.
          </p>
        </div>
      </DashboardLayout>
    );
  }

  const q = `month=${month}${employeeId ? `&employee_id=${employeeId}` : ""}`;
  const collected = totals.ns + totals.tb + totals.emi;
  const ach = totals.target > 0 ? Math.round((collected / totals.target) * 100) : 0;

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-6 pb-12">
        {/* Top header & actions */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
              <FileSpreadsheet className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">Performance Report &amp; Scorecard</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {data?.is_partial_period ? "Period" : "Active Cycle"}:{" "}
                <span className="font-semibold text-emerald-800">
                  {(data?.is_partial_period ? data.period_label : data?.month_label) || month || "Loading..."}
                </span>
                {data && (
                  <span className="ml-1">
                    • as of <span className="font-semibold text-slate-700">{data.as_of}</span> • TWD{" "}
                    <span className="font-semibold text-slate-700">{data.twd}</span>
                    {data.twd_is_default ? " (default)" : ""}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={load}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <Link
              href={`/reports/performance/inputs?${q}`}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-xs font-semibold text-emerald-800 shadow-2xs transition"
            >
              <ClipboardEdit className="h-3.5 w-3.5" />
              <span>Performance Inputs</span>
            </Link>
            <Link
              href={`/reports/performance/print?${q}${periodQuery}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white shadow-2xs transition"
              title="One employee per A4 landscape page"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / PDF</span>
            </Link>
          </div>
        </div>

        {/* Filters */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100 text-xs font-bold text-slate-700 uppercase tracking-wider">
            <Filter className="h-3.5 w-3.5 text-emerald-700" />
            <span>Filters</span>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-full sm:w-auto">
              <div className="flex items-center justify-between gap-3 mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">Report Period</label>
                <div className="inline-flex rounded-md border border-slate-300 bg-slate-100 p-0.5 text-[11px] font-bold">
                  {(["month", "day", "range"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setMode(m);
                        if (m === "day" && day) setMonth(day.slice(0, 7));
                        if (m === "range" && rangeFrom) setMonth(rangeFrom.slice(0, 7));
                      }}
                      className={`px-2.5 py-0.5 rounded ${
                        mode === m ? "bg-white text-emerald-800 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {m === "month" ? "Monthly" : m === "day" ? "Daily" : "Range"}
                    </button>
                  ))}
                </div>
              </div>
              {mode === "month" && (
                <input
                  type="month"
                  value={month}
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                  className={periodInputCls}
                />
              )}
              {mode === "day" && (
                <input
                  type="date"
                  value={day}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setDay(e.target.value);
                    setMonth(e.target.value.slice(0, 7));
                  }}
                  className={periodInputCls}
                />
              )}
              {mode === "range" && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={rangeFrom}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) return;
                      setRangeFrom(v);
                      setMonth(v.slice(0, 7));
                      // keep the range inside one month
                      if (!rangeTo || rangeTo.slice(0, 7) !== v.slice(0, 7) || rangeTo < v) setRangeTo(v);
                    }}
                    className={`${periodInputCls} min-w-0 flex-1`}
                    aria-label="From date"
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <input
                    type="date"
                    value={rangeTo}
                    min={rangeFrom}
                    max={rangeFrom ? monthEnd(rangeFrom) : undefined}
                    onChange={(e) => e.target.value && setRangeTo(e.target.value)}
                    className={`${periodInputCls} min-w-0 flex-1`}
                    aria-label="To date"
                  />
                </div>
              )}
            </div>
            <div className="w-full sm:w-auto">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Filter by Employee</label>
              <TrackerEmployeeSelect employees={employees} value={employeeId} onChange={setEmployeeId} allowAll />
            </div>
          </div>
        </div>

        {/* KPI summary */}
        {data && data.trackers.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard icon={<TrendingUp className="h-3.5 w-3.5" />} label="Target (TG)" value={fmtTaka(totals.target)} hint="Monthly Goal" />
            <KpiCard icon={<TakaIcon className="h-3.5 w-3.5" />} label="New Sales" value={fmtTaka(totals.ns)} hint="Booking / Down Payment" tone="emerald" />
            <KpiCard icon={<Layers className="h-3.5 w-3.5" />} label="TB + EMI" value={fmtTaka(totals.tb + totals.emi)} hint={`TB ${fmtTaka(totals.tb)} • EMI ${fmtTaka(totals.emi)}`} tone="purple" />
            <KpiCard icon={<Banknote className="h-3.5 w-3.5" />} label="Total Collection" value={fmtTaka(collected)} hint={`${ach}% of target`} tone="featured" />
            <KpiCard icon={<Wallet className="h-3.5 w-3.5" />} label="Expected (Plan)" value={fmtTaka(totals.expected)} hint={`Unpaid ${fmtTaka(totals.unpaid)}`} tone="amber" />
            <KpiCard
              icon={<Award className="h-3.5 w-3.5" />}
              label="Avg Marking"
              value={`${totals.marking.toFixed(1)} / 100`}
              hint={`${data.trackers.length} employee(s)`}
              tone="sky"
            />
          </div>
        )}

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        {/* Employee scorecards */}
        {loading && !data ? (
          <Skeleton className="h-[600px] w-full" />
        ) : data && data.trackers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-slate-400 font-medium">
            No active employees found for this month.
          </div>
        ) : data ? (
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-xs font-bold text-emerald-800">1</span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Employee Scorecards</h3>
                  <p className="text-xs text-slate-500">Scores, EMI / TB portfolio, monthly &amp; weekly activity and collection plan</p>
                </div>
              </div>
              <div className="text-xs font-semibold text-slate-600 bg-white px-3 py-1 rounded-full border border-slate-200 shadow-2xs self-start sm:self-auto">
                Showing <span className="text-emerald-700 font-bold">{data.trackers.length}</span> Employees
              </div>
            </div>
            <div className="p-3 sm:p-4 space-y-6">
              {data.trackers.map((t) => (
                // Off-screen cards skip layout & paint until scrolled near (big win with "All employees")
                <div key={t.header.employee_id} style={{ contentVisibility: "auto", containIntrinsicSize: "auto 1500px" }}>
                  <MonthlyTrackerScreen
                    tracker={t}
                    monthLabel={data.is_partial_period ? data.period_label || data.month_label : data.month_label}
                    month={data.month}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
