"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardEdit, Printer, RefreshCw, ShieldAlert, Target } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Button, Skeleton } from "@/components/ui";
import { MonthlyTrackerSheet } from "@/components/reports/monthly-tracker-sheet";
import {
  TrackerEmployeeSelect,
  currentDhakaMonth,
  useTrackerEmployees,
} from "@/components/reports/tracker-employee-select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { MonthlyTrackerResponse } from "@/types/monthly-tracker";

const TITLE = "Monthly Tracker";
const SUBTITLE = "Per-employee scorecard — Sunset Group monthly tracker format";

export default function MonthlyTrackerPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);

  const employees = useTrackerEmployees();
  const [month, setMonth] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [data, setData] = useState<MonthlyTrackerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("month");
    setMonth(m && /^\d{4}-\d{2}$/.test(m) ? m : currentDhakaMonth());
    setEmployeeId(params.get("employee_id") || "");
  }, []);

  const load = useCallback(async () => {
    if (!month) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api.monthlyTracker.get(month, employeeId ? Number(employeeId) : undefined));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load the monthly tracker.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [month, employeeId]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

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
          <p className="text-sm text-slate-600">Only Administrators and Sub-Administrators can open this report.</p>
        </div>
      </DashboardLayout>
    );
  }

  const printHref = `/reports/monthly-tracker/print?month=${month}${employeeId ? `&employee_id=${employeeId}` : ""}`;
  const inputsHref = `/reports/monthly-tracker/inputs?month=${month}${employeeId ? `&employee_id=${employeeId}` : ""}`;

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4">
        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 rounded-md border border-slate-300 px-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-green-600"
          />
          <TrackerEmployeeSelect employees={employees} value={employeeId} onChange={setEmployeeId} allowAll />
          {data && (
            <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700">
              TWD: {data.twd}
              {data.twd_is_default ? " (default)" : ""} • as of {data.as_of}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Link href={inputsHref}>
              <Button variant="secondary" size="sm">
                <ClipboardEdit className="mr-1 h-3.5 w-3.5" /> Tracker Inputs
              </Button>
            </Link>
            <Link href="/reports/performance-collection">
              <Button variant="ghost" size="sm">
                <Target className="mr-1 h-3.5 w-3.5" /> Old Performance Report
              </Button>
            </Link>
            <Button size="sm" onClick={() => window.open(printHref, "_blank")} disabled={!data}>
              <Printer className="mr-1 h-3.5 w-3.5" /> Print (A4 Landscape)
            </Button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>
        )}

        {loading && !data ? (
          <Skeleton className="h-[600px] w-full" />
        ) : data && data.trackers.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No active employees found for this month.
          </div>
        ) : (
          data?.trackers.map((t) => (
            <div
              key={t.header.employee_id}
              className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
            >
              <div className="min-w-[1100px]">
                <MonthlyTrackerSheet tracker={t} monthLabel={data.month_label} />
              </div>
            </div>
          ))
        )}
      </div>
    </DashboardLayout>
  );
}
