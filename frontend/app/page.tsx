"use client";

import React, { useState, useEffect, useCallback, Suspense, useRef, useMemo } from "react";
import Link from "next/link";
import {
  PhoneCall,
  PhoneForwarded,
  Clock,
  Users,
  MapPin,
  TrendingUp,
  Banknote,
  Target,
  ArrowRight,
  Filter,
  RotateCcw,
  AlertCircle,
  Bell,
  Phone,
  ChevronRight,
  Printer,
  Flag,
  CheckCircle2,
  Search,
  X,
  Check,
  ChevronsUpDown,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { KPILeaderboard } from "@/components/dashboard/kpi-leaderboard";
import { FinancialCharts } from "@/components/dashboard/financial-charts";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  StatCard,
  Badge,
  Button,
  Skeleton,
} from "@/components/ui";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { DashboardSummary, User, Report, ReminderItem, ReminderSummary } from "@/types";
import {
  cn,
  formatBDT,
  formatMinutes,
  getDhakaToday,
  getDhakaDateOffset,
  formatReadableDate,
  formatEmployeeId,
} from "@/lib/utils";

function DashboardContent() {
  const { user, loading: authLoading, isAdmin, isTL } = useAuth();

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | "all">("all");
  const [datePreset, setDatePreset] = useState<"today" | "week" | "month" | "30days" | "year" | "custom">("today");

  useEffect(() => {
    const today = getDhakaToday();
    setStartDate(today);
    setEndDate(today);
  }, []);

  // State
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [recentReports, setRecentReports] = useState<Report[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [reminderSummary, setReminderSummary] = useState<ReminderSummary | null>(null);
  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Searchable Employee Combobox State (Dashboard Reporting Filter)
  const [empComboboxOpen, setEmpComboboxOpen] = useState(false);
  const [empSearchQuery, setEmpSearchQuery] = useState("");
  const empDropdownRef = useRef<HTMLDivElement>(null);
  const empSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!empComboboxOpen) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (empDropdownRef.current && !empDropdownRef.current.contains(e.target as Node)) {
        setEmpComboboxOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEmpComboboxOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [empComboboxOpen]);

  useEffect(() => {
    if (empComboboxOpen) {
      setTimeout(() => empSearchInputRef.current?.focus(), 50);
    }
  }, [empComboboxOpen]);

  const selectedDashboardEmployee = useMemo(() => {
    if (selectedEmployeeId === "all") return null;
    return employees.find((e) => e.id === selectedEmployeeId);
  }, [employees, selectedEmployeeId]);

  const filteredDashboardEmployees = useMemo(() => {
    if (!empSearchQuery.trim()) return employees;
    const q = empSearchQuery.toLowerCase().trim();

    // Priority 1: Names or usernames starting with the query (first letter / prefix)
    const startsWithName: User[] = [];
    // Priority 2: Other substring matches in name, username, or EMP ID
    const containsMatch: User[] = [];

    for (const emp of employees) {
      const name = (emp.full_name || "").toLowerCase();
      const username = (emp.username || "").toLowerCase();
      const idStr = formatEmployeeId(emp.id).toLowerCase();

      if (name.startsWith(q) || username.startsWith(q)) {
        startsWithName.push(emp);
      } else if (name.includes(q) || username.includes(q) || idStr.includes(q)) {
        containsMatch.push(emp);
      }
    }

    return [...startsWithName, ...containsMatch];
  }, [employees, empSearchQuery]);

  // Fetch admin employee list
  useEffect(() => {
    if (!authLoading && user && isAdmin) {
      api.employees
        .list({ is_active: true, limit: 500 })
        .then((data) => setEmployees(data))
        .catch(() => {});
    }
  }, [authLoading, user, isAdmin]);

  const loadDashboardData = useCallback(async () => {
    if (authLoading || !user) return;
    if (!startDate || !endDate) return;
    setLoading(true);
    setError(null);
    try {
      const empIdParam =
        selectedEmployeeId !== "all" ? Number(selectedEmployeeId) : undefined;

      const [summaryData, reportsData, remindersRes] = await Promise.all([
        api.dashboard.getSummary({
          start_date: startDate,
          end_date: endDate,
          employee_id: empIdParam,
        }),
        api.reports.list({
          start_date: startDate,
          end_date: endDate,
          employee_id: empIdParam,
          limit: 10,
        }),
        api.reminders.get(empIdParam).catch(() => null),
      ]);

      setSummary(summaryData);
      setRecentReports(Array.isArray(reportsData) ? reportsData : []);
      if (remindersRes) {
        setReminders(remindersRes.reminders || []);
        setReminderSummary(remindersRes.summary || null);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to load dashboard data. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }, [authLoading, user, startDate, endDate, selectedEmployeeId]);

  useEffect(() => {
    if (!authLoading && user) {
      loadDashboardData();
    }
  }, [authLoading, user, loadDashboardData]);

  const handleResetFilters = () => {
    const today = getDhakaToday();
    setStartDate(today);
    setEndDate(today);
    setSelectedEmployeeId("all");
    setDatePreset("today");
    setEmpSearchQuery("");
    setEmpComboboxOpen(false);
  };

  const handlePresetDate = (preset: "today" | "week" | "month" | "30days" | "year") => {
    setDatePreset(preset);
    const today = getDhakaToday();
    if (preset === "today") {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === "week") {
      setStartDate(getDhakaDateOffset(-7));
      setEndDate(today);
    } else if (preset === "month") {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
    } else if (preset === "30days") {
      setStartDate(getDhakaDateOffset(-30));
      setEndDate(today);
    } else if (preset === "year") {
      setStartDate(`${today.slice(0, 4)}-01-01`);
      setEndDate(today);
    }
  };

  return (
    <DashboardLayout
      title="Dashboard"
      subtitle="Overview of daily call activities, customer meetings, and collections"
    >
      <div className="space-y-6">
        {/* ── Today's Reminders Banner (Simple & Compact) ─────────────────── */}
        {reminders.length > 0 && (
          <div className="bg-emerald-900 text-white rounded-lg p-2.5 sm:px-4 sm:py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs shadow-xs border border-emerald-800">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1.5 font-bold text-white shrink-0">
                <Bell className="w-4 h-4 text-emerald-300" />
                Reminders ({reminders.length}):
              </span>

              {reminders.slice(0, 3).map((r) => (
                <Link
                  key={r.id}
                  href={r.link || "/calls"}
                  className="inline-flex items-center gap-1.5 bg-emerald-800/90 hover:bg-emerald-700 text-emerald-100 hover:text-white px-2.5 py-1 rounded text-xs transition-colors"
                >
                  <span className="font-semibold truncate max-w-[200px]">{r.title}</span>
                  {r.phone_number && (
                    <span className="text-[10px] text-emerald-300 font-mono">({r.phone_number})</span>
                  )}
                  <ChevronRight className="w-3 h-3 text-emerald-300 shrink-0" />
                </Link>
              ))}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {reminderSummary?.slot_nudge && (
                <span className="text-[11px] font-medium text-emerald-200 bg-emerald-950/70 px-2 py-0.5 rounded border border-emerald-800">
                  {reminderSummary.slot_nudge}
                </span>
              )}
              <Link
                href="/calls"
                className="text-xs font-semibold text-emerald-200 hover:text-white underline hover:no-underline"
              >
                View all →
              </Link>
            </div>
          </div>
        )}

        {/* ── Filters Section ─────────────────────────────────────────────── */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-2xs p-3 sm:p-4 relative z-30">
            <div className="space-y-3">
              {/* Top Header: Title & Action Buttons */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-green-50 border border-green-200 flex items-center justify-center text-green-700">
                    <Filter className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h2 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Reporting Filter
                    </h2>
                    <p className="text-[11px] text-slate-500 hidden sm:block">
                      Filter dashboard KPI overview by date range or specific employee
                    </p>
                  </div>
                </div>

                {/* Actions: Reset & Print / PDF */}
                <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleResetFilters}
                    className="text-xs flex-1 sm:flex-initial"
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1" />
                    Reset
                  </Button>

                  {(isAdmin || isTL) && (
                    <Link
                      href={`/reports/print?start_date=${startDate}&end_date=${endDate}&employee_id=${selectedEmployeeId}&preset=${datePreset}`}
                      target="_blank"
                      className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-md text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs flex-1 sm:flex-initial text-center whitespace-nowrap"
                      title="Print or Save as PDF Executive Performance Report for this period"
                    >
                      <Printer className="w-3.5 h-3.5 mr-1 text-slate-600" />
                      Print / PDF Report
                    </Link>
                  )}
                </div>
              </div>

              {/* Row 2: Structured Controls */}
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                {/* Quick Date Presets: Smooth horizontal scrollable pill bar */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-none">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0 mr-1">
                    Quick:
                  </span>
                  {[
                    { id: "today", label: "Today" },
                    { id: "week", label: "This Week" },
                    { id: "month", label: "This Month" },
                    { id: "30days", label: "30 Days" },
                    { id: "year", label: "This Year" },
                  ].map((p) => {
                    const active = datePreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handlePresetDate(p.id as "today" | "week" | "month" | "30days" | "year")}
                        className={cn(
                          "px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer shrink-0",
                          active
                            ? "bg-green-700 text-white shadow-xs font-bold"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                {/* Date range pickers & Employee Selector Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 items-end">
                  {/* From Date */}
                  <div className="flex flex-col gap-1">
                    <label htmlFor="start_date" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      From
                    </label>
                    <input
                      id="start_date"
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        setDatePreset("custom");
                      }}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-green-600/30 focus:border-green-600 focus:outline-none bg-white"
                    />
                  </div>

                  {/* To Date */}
                  <div className="flex flex-col gap-1">
                    <label htmlFor="end_date" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      To
                    </label>
                    <input
                      id="end_date"
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        setDatePreset("custom");
                      }}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-green-600/30 focus:border-green-600 focus:outline-none bg-white"
                    />
                  </div>

                  {/* Searchable Employee Selector (Admin only) */}
                  {isAdmin && (
                    <div className="flex flex-col gap-1 col-span-2 sm:col-span-2 md:col-span-1 lg:col-span-2 relative z-30">
                      <label htmlFor="employee_select" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Employee
                      </label>
                      <div ref={empDropdownRef} className="relative w-full">
                        <button
                          type="button"
                          id="employee_select"
                          onClick={() => setEmpComboboxOpen(!empComboboxOpen)}
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:border-slate-400 active:bg-slate-50 transition-colors flex items-center justify-between gap-2 shadow-2xs focus:outline-none focus:ring-2 focus:ring-green-600/30 focus:border-green-600 cursor-pointer"
                          title="Click or tap to search and choose employee"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 truncate">
                            <Users className="w-3.5 h-3.5 text-green-700 shrink-0" />
                            {selectedDashboardEmployee ? (
                              <div className="flex items-center gap-1.5 min-w-0 truncate">
                                <span className="font-bold text-slate-900 truncate">
                                  {selectedDashboardEmployee.full_name}
                                </span>
                                <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded shrink-0">
                                  {formatEmployeeId(selectedDashboardEmployee.id)}
                                </span>
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border shrink-0 ${
                                    selectedDashboardEmployee.role === "tl"
                                      ? "bg-amber-50 text-amber-800 border-amber-200"
                                      : selectedDashboardEmployee.role === "co"
                                      ? "bg-purple-50 text-purple-800 border-purple-200"
                                      : "bg-blue-50 text-blue-800 border-blue-200"
                                  }`}
                                >
                                  {selectedDashboardEmployee.role === "tl"
                                    ? "TL"
                                    : selectedDashboardEmployee.role === "co"
                                    ? "CO"
                                    : "Exec"}
                                </span>
                              </div>
                            ) : (
                              <span className="font-bold text-slate-800">
                                All Employees ({employees.length})
                              </span>
                            )}
                          </div>
                          <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>

                        {/* Searchable Dropdown Popover */}
                        {empComboboxOpen && (
                          <div className="absolute left-0 right-0 sm:left-auto sm:right-0 sm:w-88 top-full mt-1.5 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-100 text-slate-900">
                            {/* Search Input Box */}
                            <div className="p-2 border-b border-slate-100 bg-slate-50/80">
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  ref={empSearchInputRef}
                                  type="text"
                                  value={empSearchQuery}
                                  onChange={(e) => setEmpSearchQuery(e.target.value)}
                                  placeholder="Type name or first letter (e.g. Z, Zahir, EMP-01)..."
                                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-green-600 font-medium"
                                />
                                {empSearchQuery && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEmpSearchQuery("");
                                      empSearchInputRef.current?.focus();
                                    }}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Summary Bar */}
                            <div className="px-3 py-1 bg-slate-100/70 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                              <span>
                                {empSearchQuery
                                  ? `Matching (${filteredDashboardEmployees.length})`
                                  : `All Staff (${employees.length})`}
                              </span>
                              {empSearchQuery && (
                                <span className="text-[9px] lowercase font-normal text-slate-400">
                                  starts with &quot;{empSearchQuery}&quot; shown first
                                </span>
                              )}
                            </div>

                            {/* Options List */}
                            <div className="max-h-60 sm:max-h-72 overflow-y-auto divide-y divide-slate-100">
                              {/* "All Employees" option (only if not searching or if 'all' matches query) */}
                              {(!empSearchQuery || "all employees".includes(empSearchQuery.toLowerCase())) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedEmployeeId("all");
                                    setEmpComboboxOpen(false);
                                    setEmpSearchQuery("");
                                  }}
                                  className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                    selectedEmployeeId === "all"
                                      ? "bg-green-50/80 text-green-950 font-bold"
                                      : "hover:bg-slate-50 text-slate-800"
                                  }`}
                                >
                                  <div className="flex items-center gap-2">
                                    <Users className="w-3.5 h-3.5 text-green-700" />
                                    <span className="text-xs font-bold">All Employees</span>
                                    <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded font-mono">
                                      {employees.length} staff
                                    </span>
                                  </div>
                                  {selectedEmployeeId === "all" && (
                                    <Check className="w-3.5 h-3.5 text-green-700 shrink-0" />
                                  )}
                                </button>
                              )}

                              {filteredDashboardEmployees.length > 0 ? (
                                filteredDashboardEmployees.map((emp) => {
                                  const isSelected = selectedEmployeeId === emp.id;
                                  const roleTag =
                                    emp.role === "tl"
                                      ? "TL"
                                      : emp.role === "co"
                                      ? "CO"
                                      : emp.role === "admin"
                                      ? "Admin"
                                      : emp.role === "sub_admin"
                                      ? "Sub-Admin"
                                      : "Exec";
                                  return (
                                    <button
                                      key={emp.id}
                                      type="button"
                                      onClick={() => {
                                        setSelectedEmployeeId(emp.id);
                                        setEmpComboboxOpen(false);
                                        setEmpSearchQuery("");
                                      }}
                                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                        isSelected
                                          ? "bg-green-50/80 text-green-950 font-bold"
                                          : "hover:bg-slate-50 text-slate-800"
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="text-xs truncate">{emp.full_name}</span>
                                        <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded shrink-0">
                                          {formatEmployeeId(emp.id)}
                                        </span>
                                        <span
                                          className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border shrink-0 ${
                                            emp.role === "tl"
                                              ? "bg-amber-50 text-amber-800 border-amber-200"
                                              : emp.role === "co"
                                              ? "bg-purple-50 text-purple-800 border-purple-200"
                                              : "bg-blue-50 text-blue-800 border-blue-200"
                                          }`}
                                        >
                                          {roleTag}
                                        </span>
                                      </div>
                                      {isSelected && (
                                        <Check className="w-3.5 h-3.5 text-green-700 shrink-0" />
                                      )}
                                    </button>
                                  );
                                })
                              ) : (
                                <div className="p-4 text-center text-xs text-slate-400">
                                  No employees found matching &quot;{empSearchQuery}&quot;
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* For regular employees: show their employee ID badge */}
                  {!isAdmin && user && (
                    <div className="flex items-center gap-1.5 text-xs text-slate-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg col-span-2 sm:col-span-2 md:col-span-1">
                      <span className="text-emerald-800 font-medium">Employee ID:</span>
                      <span className="font-mono font-bold text-emerald-950 bg-white border border-emerald-300 px-1.5 py-0.5 rounded shadow-2xs">
                        {formatEmployeeId(user.id)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
        </div>

        {/* ── Error Banner ─────────────────────────────────────────────────── */}
        {error && (
          <div className="p-4 rounded-md bg-rose-50 border border-rose-200 flex items-start gap-3 text-sm text-rose-800">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Unable to load dashboard data</p>
              <p className="text-xs mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {/* ── KPI Summary Cards ────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {loading ? (
            Array.from({ length: 8 }).map((_, i) => (
              <Card key={i} className="p-4">
                <Skeleton className="h-4 w-24 mb-3" />
                <Skeleton className="h-7 w-16 mb-2" />
                <Skeleton className="h-3 w-32" />
              </Card>
            ))
          ) : (
            <>
              <StatCard
                title="Calls Dialed"
                value={summary?.total_calls_dialed ?? 0}
                subtitle={`${summary?.total_reports ?? 0} reports in period`}
                icon={<PhoneCall className="w-4 h-4" />}
                badge={
                  summary?.red_flagged_count && summary.red_flagged_count > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-300 animate-pulse">
                      <Flag className="w-2.5 h-2.5 fill-rose-600 text-rose-600" />
                      {summary.red_flagged_count} Red Flag{summary.red_flagged_count > 1 ? "s" : ""} (&lt;150)
                    </span>
                  ) : undefined
                }
              />
              <StatCard
                title="Connected Calls"
                value={summary?.total_calls_connected ?? 0}
                subtitle={
                  summary?.connection_rate_pct !== null && summary?.connection_rate_pct !== undefined
                    ? `${summary.connection_rate_pct}% connection rate`
                    : "No dialed calls"
                }
                icon={<PhoneForwarded className="w-4 h-4" />}
                badge={
                  summary?.connection_rate_pct !== null &&
                  summary?.connection_rate_pct !== undefined && (
                    <Badge variant={summary.connection_rate_pct >= 40 ? "success" : "warning"}>
                      {summary.connection_rate_pct}%
                    </Badge>
                  )
                }
              />
              <StatCard
                title="Call Duration"
                value={formatMinutes(summary?.total_call_duration_minutes)}
                subtitle="Total phone engagement"
                icon={<Clock className="w-4 h-4" />}
              />
              <StatCard
                title="Meeting Time"
                value={formatMinutes(summary?.total_meeting_time_minutes)}
                subtitle={`${summary?.total_indoor_cx ?? 0} indoor customers`}
                icon={<Users className="w-4 h-4" />}
              />
              <StatCard
                title="Outdoor Visits"
                value={summary?.total_outdoor_visits ?? 0}
                subtitle="Client on-site visits"
                icon={<MapPin className="w-4 h-4" />}
              />
              <StatCard
                title="Actual Collection"
                value={formatBDT(summary?.actual_collection_bdt)}
                subtitle="Cash & bank collected"
                icon={<Banknote className="w-4 h-4 text-emerald-600" />}
              />
              <StatCard
                title="Payment Commitments"
                value={formatBDT(summary?.commitments_bdt)}
                subtitle="Expected future cashflows"
                icon={<TrendingUp className="w-4 h-4 text-green-700" />}
              />
              <StatCard
                title="Reports Submitted"
                value={`${summary?.submitted_reports ?? 0} / ${summary?.total_reports ?? 0}`}
                subtitle={
                  summary?.total_reports
                    ? `${Math.round(((summary.submitted_reports ?? 0) / summary.total_reports) * 100)}% finalized`
                    : "0% finalized"
                }
                icon={<Target className="w-4 h-4" />}
              />
            </>
          )}
        </div>

        {/* ── Dialing Red Flag Monitor (< 150 Calls/Day) ───────────────────── */}
        {summary?.red_flagged_reports && summary.red_flagged_reports.length > 0 && (
          <Card className="border-rose-200 bg-rose-50/20 overflow-hidden shadow-xs">
            <CardHeader className="bg-gradient-to-r from-rose-100/80 to-rose-50 border-b border-rose-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded-lg bg-rose-600 text-white shrink-0 shadow-xs">
                    <Flag className="w-4 h-4 fill-white" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-sm sm:text-base font-extrabold text-rose-950 uppercase tracking-wide">
                        Dialing Red Flag Monitor — Less Than 150 Calls/Day
                      </CardTitle>
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white animate-pulse">
                        {summary.red_flagged_count ?? 0} Report{(summary.red_flagged_count ?? 0) > 1 ? "s" : ""}
                      </span>
                    </div>
                    <p className="text-xs text-rose-700 mt-0.5">
                      Daily call activity falling short of the mandatory 150 dialed calls benchmark.
                    </p>
                  </div>
                </div>

                <Link
                  href="/reports"
                  className="text-xs font-bold text-rose-800 hover:text-rose-950 bg-white/90 hover:bg-white border border-rose-300 px-3 py-1.5 rounded-lg transition-all inline-flex items-center gap-1 shadow-2xs"
                >
                  <span>Open in Reports</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-rose-100/40 border-b border-rose-200 text-rose-900 text-[11px] font-bold uppercase tracking-wider">
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-3">Report Date</th>
                      <th className="py-2.5 px-3 text-center">Dialed / Benchmark</th>
                      <th className="py-2.5 px-3 text-center">Deficit</th>
                      <th className="py-2.5 px-3 text-center">Meetings Context</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100 bg-white">
                    {summary.red_flagged_reports.map((item, idx) => (
                      <tr key={`${item.report_id}-${idx}`} className="hover:bg-rose-50/50 transition-colors">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{item.employee_name}</span>
                            <span className="font-mono text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded">
                              {formatEmployeeId(item.employee_id)}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-medium whitespace-nowrap">
                          {formatReadableDate(item.report_date)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="inline-flex items-center gap-1 font-bold text-rose-700 bg-rose-100 px-2.5 py-1 rounded-full border border-rose-300">
                            <Flag className="w-3 h-3 fill-rose-600 text-rose-600 shrink-0" />
                            <span>{item.total_dialed}</span>
                            <span className="text-rose-500 font-normal">/ {item.threshold}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="font-mono text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                            -{item.deficit} calls
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center text-slate-600">
                          {item.outdoor_visits > 0 || item.indoor_cx > 0 ? (
                            <span className="text-[11px] text-slate-700 font-medium">
                              {item.outdoor_visits > 0 && `${item.outdoor_visits} outdoor`}
                              {item.outdoor_visits > 0 && item.indoor_cx > 0 && ", "}
                              {item.indoor_cx > 0 && `${item.indoor_cx} indoor`}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">No meetings</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <Badge variant={item.status === "submitted" ? "success" : "warning"} className="text-[10px] capitalize">
                            {item.status}
                          </Badge>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Link
                            href={`/calls?date=${item.report_date}&employee_id=${item.employee_id}`}
                            className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 py-1 rounded-md transition-colors"
                          >
                            <span>Inspect</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── Visual Analytics: Monthly Pace & Financial Trend (Admin/Sub-Admin Only) ─── */}
        {isAdmin && (
          <FinancialCharts
            startDate={startDate}
            endDate={endDate}
            employeeId={selectedEmployeeId}
          />
        )}

        {/* ── KPI Targets Achievement & Team Leaderboard ───────────────────── */}
        <KPILeaderboard
          startDate={startDate}
          endDate={endDate}
          employeeId={selectedEmployeeId}
        />

        {/* ── Financial Split & Activity Section ───────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Sales vs Collection Breakdown */}
          <Card>
            <CardHeader>
              <CardTitle>Financial Summary</CardTitle>
              <Badge variant="neutral">Period Totals</Badge>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  <div className="py-2.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">New Sales Collection</p>
                      <p className="text-[11px] text-slate-500">Immediate down-payment receipts</p>
                    </div>
                    <span className="text-sm font-bold text-emerald-700">
                      {formatBDT(summary?.new_sales_collection_bdt ?? summary?.total_new_sales ?? 0)}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">TB (Token to Booking) Collection</p>
                      <p className="text-[11px] text-slate-500">Booking confirmation payments</p>
                    </div>
                    <span className="text-sm font-bold text-emerald-700">
                      {formatBDT(summary?.tb_collection_bdt ?? 0)}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">EMI Collection</p>
                      <p className="text-[11px] text-slate-500">Recurring customer installments</p>
                    </div>
                    <span className="text-sm font-bold text-emerald-700">
                      {formatBDT(summary?.emi_collection_bdt ?? 0)}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between bg-emerald-50/70 px-2 rounded">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Total Money Collected</p>
                      <p className="text-[10px] text-slate-500">Sum of all actual receipts</p>
                    </div>
                    <span className="text-base font-extrabold text-emerald-700">
                      {formatBDT(summary?.actual_collection_bdt ?? 0)}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">Payment Commitments</p>
                      <p className="text-[11px] text-slate-500">Promise to pay within next days</p>
                    </div>
                    <span className="text-sm font-bold text-green-800">
                      {formatBDT(summary?.sales_commitments_bdt ?? Math.max(0, (summary?.commitments_bdt ?? 0) - (summary?.tb_commitments_bdt ?? 0)))}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">TB Commitments</p>
                      <p className="text-[11px] text-slate-500">Token-to-Booking upcoming commitments</p>
                    </div>
                    <span className="text-sm font-bold text-green-800">
                      {formatBDT(summary?.tb_commitments_bdt ?? 0)}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between bg-slate-50 px-2 rounded">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Total Commitments</p>
                      <p className="text-[10px] text-slate-500">Total upcoming promised payments</p>
                    </div>
                    <span className="text-base font-extrabold text-green-900">
                      {formatBDT(summary?.commitments_bdt ?? 0)}
                    </span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Call Activity by Time Slot */}
          <Card>
            <CardHeader>
              <CardTitle>Call Activity by Time Slot</CardTitle>
              <Badge variant="neutral">Operating Hours</Badge>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : (
                <div className="space-y-4">
                  {[
                    { key: "10_to_1", label: "10:00 AM – 01:00 PM", count: summary?.by_slot?.["10_to_1"]?.dialed ?? 0 },
                    { key: "2_to_5", label: "02:00 PM – 05:00 PM", count: summary?.by_slot?.["2_to_5"]?.dialed ?? 0 },
                    { key: "5_to_6", label: "05:00 PM – 06:00 PM", count: summary?.by_slot?.["5_to_6"]?.dialed ?? 0 },
                  ].map((slot) => {
                    const total = summary?.total_calls_dialed || 1;
                    const pct = Math.round((slot.count / total) * 100);
                    return (
                      <div key={slot.key} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700">{slot.label}</span>
                          <span className="font-bold text-slate-900">
                            {slot.count} calls ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-green-700 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}

                  <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <span>Active Calling Hours: 7 Hours</span>
                    <Link
                      href="/calls"
                      className="text-green-700 hover:text-green-800 font-semibold inline-flex items-center gap-1"
                    >
                      Enter Call Activity <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* ── Recent Daily Reports Table ───────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>Recent Daily Reports</CardTitle>
            <Link
              href="/reports"
              className="text-xs font-semibold text-green-700 hover:text-green-800 flex items-center gap-1"
            >
              View All Reports <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider">
                  <th className="py-2.5 px-4 font-semibold">Report Date</th>
                  {isAdmin && <th className="py-2.5 px-4 font-semibold">Employee</th>}
                  <th className="py-2.5 px-4 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i}>
                      <td className="py-3 px-4"><Skeleton className="h-4 w-24" /></td>
                      {isAdmin && <td className="py-3 px-4"><Skeleton className="h-4 w-28" /></td>}
                      <td className="py-3 px-4"><Skeleton className="h-4 w-16" /></td>
                      <td className="py-3 px-4 text-right"><Skeleton className="h-4 w-16 ml-auto" /></td>
                    </tr>
                  ))
                ) : !Array.isArray(recentReports) || recentReports.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAdmin ? 4 : 3}
                      className="py-8 text-center text-slate-400"
                    >
                      No daily reports found for this selected period.
                    </td>
                  </tr>
                ) : (
                  recentReports.map((report) => (
                    <tr key={report.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {formatReadableDate(report.report_date)}
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-4 text-slate-600">
                          {report.employee_name || `Employee #${report.employee_id}`}
                        </td>
                      )}
                      <td className="py-3 px-4">
                        <Badge variant={report.is_submitted ? "success" : "warning"}>
                          {report.is_submitted ? "Submitted" : "Draft"}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Link
                          href={`/calls?date=${report.report_date}&employee_id=${report.employee_id}`}
                          className="text-green-700 hover:text-green-800 font-semibold"
                        >
                          Open & Edit →
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500">
          Loading Dashboard...
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
