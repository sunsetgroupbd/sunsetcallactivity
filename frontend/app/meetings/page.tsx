"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Lock,
  MapPin,
  RefreshCw,
  Save,
  Send,
  UserCheck,
  UserPlus,
  Users,
  ClipboardList,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Modal } from "@/components/ui";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { SupervisorBar } from "@/components/supervisor-bar";
import { CustomerPicker } from "@/components/meetings/customer-picker";
import { DayMeetings, OtherDuty } from "@/components/meetings/day-meetings";
import { MeetingSheet, type SheetTarget } from "@/components/meetings/meeting-sheet";
import { MEETING_METRICS, MeetingActivityEntry, MeetingMetricType, OutdoorVisitLog, Report } from "@/types";
import { cn, formatMinutes, formatReadableDate, getDhakaToday } from "@/lib/utils";

type Tab = "customers" | "onboarded" | "other" | "sheet";

const TABS: { key: Tab; label: string; short: string; icon: typeof Users; active: string }[] = [
  { key: "customers", label: "Customers", short: "Customers", icon: Users, active: "bg-emerald-700 text-white" },
  { key: "onboarded", label: "Onboarded Customers", short: "Onboarded", icon: UserPlus, active: "bg-indigo-600 text-white" },
  { key: "other", label: "Team · MG · Fair", short: "Other", icon: ClipboardList, active: "bg-amber-600 text-white" },
  { key: "sheet", label: "Daily Sheet", short: "Sheet", icon: FileSpreadsheet, active: "bg-slate-900 text-white" },
];

function emptyEntries(): Record<MeetingMetricType, MeetingActivityEntry> {
  const init: Record<string, MeetingActivityEntry> = {};
  for (const m of MEETING_METRICS) {
    init[m.key] = { metric_type: m.key, till_today: null, slot_10_to_1: null, slot_2_to_5: null, slot_5_to_6: null };
  }
  return init as Record<MeetingMetricType, MeetingActivityEntry>;
}

const cellCls =
  "w-full text-center py-1 border border-slate-300 rounded text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-green-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500";

function MeetingTimeDailyContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isAdmin, isSubAdmin } = useAuth();
  const isSupervisor = isAdmin || isSubAdmin;

  const paramEmpId = searchParams.get("employee_id");
  const [selectedEmpId, setSelectedEmpId] = useState<number | undefined>(paramEmpId ? Number(paramEmpId) : undefined);
  useEffect(() => {
    if (paramEmpId) setSelectedEmpId(Number(paramEmpId));
  }, [paramEmpId]);

  const [reportDate, setReportDate] = useState<string>(searchParams.get("date") || "");
  useEffect(() => {
    if (!reportDate) setReportDate(getDhakaToday());
  }, [reportDate]);

  const handleSelectEmployee = useCallback(
    (empId: number) => {
      setSelectedEmpId(empId);
      router.replace(`/meetings?date=${reportDate}&employee_id=${empId}`);
    },
    [reportDate, router]
  );

  const [tab, setTab] = useState<Tab>("customers");
  const [report, setReport] = useState<Report | null>(null);
  const isLocked = report?.is_submitted ?? false;
  const [entries, setEntries] = useState<Record<MeetingMetricType, MeetingActivityEntry>>(emptyEntries);
  const [logs, setLogs] = useState<OutdoorVisitLog[]>([]);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  const [customersKey, setCustomersKey] = useState(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  // Daily Sheet auto-save
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "unsaved" | "saving" | "saved" | "error">("idle");
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const isInitialMount = useRef(true);
  const isDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  const employeeId = isSupervisor ? selectedEmpId : undefined;
  const needsEmployee = isSupervisor && !selectedEmpId;

  const loadMeetingData = useCallback(async (dateStr: string, empId?: number, quiet = false) => {
    if (!quiet) setLoading(true);
    isInitialMount.current = true;
    isDirtyRef.current = false;
    setAutoSaveStatus("idle");
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    try {
      let r: Report;
      try {
        r = await api.reports.getByDate(dateStr, empId);
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 404) r = await api.reports.create(dateStr, empId);
        else throw err;
      }
      setReport(r);

      const [meetingData, dayLogs] = await Promise.all([
        api.meetings.get(r.id),
        api.meetings.getOutdoorLogs(dateStr, empId),
      ]);
      const loaded = emptyEntries();
      for (const e of meetingData?.entries ?? []) {
        if (e.metric_type in loaded) loaded[e.metric_type as MeetingMetricType] = e;
      }
      setEntries(loaded);
      setLogs(dayLogs);
    } catch (err: unknown) {
      setStatusMessage({
        type: "error",
        text: err instanceof ApiError ? err.message : "Failed to load meeting activities for this date.",
      });
    } finally {
      setLoading(false);
      setTimeout(() => {
        isInitialMount.current = false;
      }, 600);
    }
  }, []);

  useEffect(() => {
    if (!reportDate || needsEmployee) return;
    loadMeetingData(reportDate, employeeId);
  }, [reportDate, employeeId, needsEmployee, loadMeetingData]);

  const handleCellChange = (metricKey: MeetingMetricType, field: keyof MeetingActivityEntry, valStr: string) => {
    if (isLocked) return;
    isDirtyRef.current = true;
    setAutoSaveStatus("unsaved");
    const trimmed = valStr.trim();
    const num = trimmed === "" ? null : Math.max(0, parseInt(trimmed, 10));
    setEntries((prev) => ({
      ...prev,
      [metricKey]: { ...prev[metricKey], [field]: num === null || isNaN(num) ? null : num },
    }));
  };

  const totals = useMemo(() => {
    const sum = (key: MeetingMetricType) => {
      const e = entries[key];
      return e ? (e.slot_10_to_1 || 0) + (e.slot_2_to_5 || 0) + (e.slot_5_to_6 || 0) : 0;
    };
    const outdoorMinutes = sum("outdoor_time_minutes");
    const indoorMinutes = sum("indoor_cx_time_minutes");
    const mgMinutes = sum("mg_time_minutes");
    const teamMeetingMinutes = sum("team_meeting_time_minutes");
    const fairMinutes = sum("fair_time_minutes");
    const totalMeetingMinutes = outdoorMinutes + indoorMinutes + mgMinutes + teamMeetingMinutes + fairMinutes;
    return {
      outdoorVisits: sum("outdoor_visit_count"),
      outdoorMinutes,
      indoorCxCount: sum("indoor_cx_count"),
      indoorMinutes,
      mgMinutes,
      teamMeetingMinutes,
      totalMeetingMinutes,
      formattedTotalTime: formatMinutes(totalMeetingMinutes),
    };
  }, [entries]);

  const saveEntries = useCallback(async () => {
    if (!report) return;
    await api.meetings.upsert(report.id, MEETING_METRICS.map((m) => entries[m.key]));
    isDirtyRef.current = false;
    setAutoSaveStatus("saved");
    setLastSavedTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  }, [report, entries]);

  const handleSaveDraft = async () => {
    if (!report) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setSaving(true);
    setAutoSaveStatus("saving");
    try {
      await saveEntries();
      setStatusMessage({ type: "success", text: "Daily sheet saved." });
    } catch (err: unknown) {
      setAutoSaveStatus("error");
      setStatusMessage({
        type: "error",
        text: err instanceof ApiError ? err.message : "Failed to save. Your entries are retained.",
      });
    } finally {
      setSaving(false);
    }
  };

  // Debounced auto-save of the Daily Sheet (1.5 s)
  useEffect(() => {
    if (isInitialMount.current || loading || !report || isLocked || !isDirtyRef.current) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        setAutoSaveStatus("saving");
        await saveEntries();
      } catch {
        setAutoSaveStatus("error");
      }
    }, 1500);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [entries, report, isLocked, loading, saveEntries]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current && !isLocked) {
        e.preventDefault();
        e.returnValue = "You have unsaved changes in your meeting report.";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isLocked]);

  const handleSubmitReport = async () => {
    if (!report) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setSubmitting(true);
    try {
      await api.meetings.upsert(report.id, MEETING_METRICS.map((m) => entries[m.key]));
      const updated = await api.reports.submit(report.id);
      setReport(updated);
      isDirtyRef.current = false;
      setAutoSaveStatus("saved");
      setSubmitModalOpen(false);
      setStatusMessage({ type: "success", text: "Report submitted. Meetings for this day are now locked." });
    } catch (err: unknown) {
      setStatusMessage({
        type: "error",
        text: err instanceof ApiError ? err.message : "Failed to submit report.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSheetSaved = async (message: string) => {
    setSheet(null);
    setStatusMessage({ type: "success", text: message });
    setCustomersKey((k) => k + 1);
    await loadMeetingData(reportDate, employeeId, true);
  };

  const dateLabel = reportDate ? formatReadableDate(reportDate) : "";
  const meetingCount = logs.filter((l) => l.status !== "cancelled").length;
  const blocked = isLocked || loading || needsEmployee;

  return (
    <DashboardLayout
      title="Meeting Activity"
      subtitle={
        isSupervisor
          ? "Review each executive's customer meetings, visits and duties"
          : "Plan and record customer meetings, visits and duties"
      }
    >
      <div className="space-y-4 pb-20 sm:pb-6">
        {isSupervisor && (
          <SupervisorBar
            isAdmin={isAdmin}
            isSubAdmin={isSubAdmin}
            selectedEmployeeId={selectedEmpId}
            onSelectEmployee={handleSelectEmployee}
            reportDate={reportDate}
            report={report}
            onReportUnlocked={(updated) => setReport(updated)}
            currentPage="meetings"
          />
        )}

        {/* ── Date, status, submit ─────────────────────────────────────────── */}
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-green-700" />
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => {
                    setReportDate(e.target.value);
                    const empQuery = employeeId ? `&employee_id=${employeeId}` : "";
                    router.replace(`/meetings?date=${e.target.value}${empQuery}`);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-green-600"
                />
              </label>
              <Badge variant={isLocked ? "success" : "warning"}>{isLocked ? "Submitted" : "Draft"}</Badge>
            </div>
            {isLocked ? (
              <span className="flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
                <Lock className="h-3.5 w-3.5" />
                Locked for edits
              </span>
            ) : (
              <Button
                size="sm"
                className="hidden sm:inline-flex"
                onClick={() => setSubmitModalOpen(true)}
                disabled={loading || saving || needsEmployee}
              >
                <Send className="mr-1.5 h-4 w-4" />
                Submit Report
              </Button>
            )}
          </CardContent>
        </Card>

        {statusMessage && (
          <Alert type={statusMessage.type} onDismiss={() => setStatusMessage(null)}>
            {statusMessage.text}
          </Alert>
        )}

        {/* ── Tabs (same style as Call Activity) ───────────────────────────── */}
        {/* phones: 4 equal tabs, icon over a short label, nothing wider than the screen */}
        <div className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 sm:flex sm:items-center sm:gap-2">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn(
                  "flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-all sm:flex-1 sm:flex-row sm:gap-1.5 sm:px-3 sm:py-2.5 sm:text-sm cursor-pointer",
                  on ? `${t.active} shadow-sm` : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="sm:hidden max-w-full truncate">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>

        {needsEmployee ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            Select an employee above to see their meetings.
          </div>
        ) : tab !== "sheet" ? (
          <>
            <DayMeetings logs={logs} dateLabel={dateLabel} onOpen={(log) => setSheet({ kind: "edit", log })} />

            {tab === "other" ? (
              <OtherDuty disabled={blocked} onPick={(visitType) => setSheet({ kind: "duty", visitType })} />
            ) : (
              <CustomerPicker
                key={tab}
                onboarded={tab === "onboarded"}
                employeeId={employeeId}
                disabled={blocked}
                refreshKey={customersKey}
                onPick={(customer, visitType) => setSheet({ kind: "customer", customer, visitType })}
              />
            )}
          </>
        ) : (
          <>
            {/* ── Daily Sheet: totals + slot table ────────────────────────── */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                { icon: MapPin, label: "Outdoor Visits", value: totals.outdoorVisits, sub: formatMinutes(totals.outdoorMinutes) },
                { icon: UserCheck, label: "Indoor CX", value: totals.indoorCxCount, sub: formatMinutes(totals.indoorMinutes) },
                {
                  icon: Users,
                  label: "Team + MG",
                  value: formatMinutes(totals.mgMinutes + totals.teamMeetingMinutes),
                  sub: `MG ${totals.mgMinutes}m · Team ${totals.teamMeetingMinutes}m`,
                },
                { icon: Clock, label: "Total Time", value: totals.formattedTotalTime, sub: `${totals.totalMeetingMinutes} min` },
              ].map((c) => {
                const Icon = c.icon;
                return (
                  <Card key={c.label} className="p-3.5">
                    <div className="mb-1 flex items-center gap-1.5 text-slate-700">
                      <Icon className="h-3.5 w-3.5 text-green-700" />
                      <span className="text-[11px] font-bold uppercase tracking-wider">{c.label}</span>
                    </div>
                    <div className="text-xl font-bold text-slate-900">{c.value}</div>
                    <p className="mt-0.5 text-xs font-medium text-slate-600">{c.sub}</p>
                  </Card>
                );
              })}
            </div>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-green-700" />
                    Meeting Time Daily Breakdown
                  </CardTitle>
                  {!isLocked && (
                    <span className="flex items-center gap-2">
                      {autoSaveStatus === "saving" && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                          <RefreshCw className="h-3 w-3 animate-spin" /> Saving…
                        </span>
                      )}
                      {autoSaveStatus === "saved" && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> Saved {lastSavedTime ? `at ${lastSavedTime}` : ""}
                        </span>
                      )}
                      {autoSaveStatus === "error" && (
                        <button
                          type="button"
                          onClick={handleSaveDraft}
                          className="flex items-center gap-1 text-[11px] font-semibold text-rose-700"
                        >
                          <AlertCircle className="h-3 w-3" /> Save failed, retry
                        </button>
                      )}
                      <Button variant="outline" size="sm" onClick={handleSaveDraft} loading={saving} disabled={loading}>
                        <Save className="mr-1 h-3.5 w-3.5" /> Save
                      </Button>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Filled in from the meetings you save. Editing a meeting recalculates its row.
                </p>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100/70 text-[11px] font-semibold text-slate-700">
                      <th className="min-w-[180px] px-4 py-2.5">Activity</th>
                      <th className="w-24 px-3 py-2.5 text-center">Till Today</th>
                      <th className="w-24 bg-green-50/50 px-3 py-2.5 text-center">10 AM – 2 PM</th>
                      <th className="w-24 bg-green-50/50 px-3 py-2.5 text-center">2 PM – 5 PM</th>
                      <th className="w-24 bg-green-50/50 px-3 py-2.5 text-center">5 PM onward</th>
                      <th className="w-24 bg-slate-50 px-3 py-2.5 text-center font-bold">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {MEETING_METRICS.map((metric) => {
                      const e = entries[metric.key];
                      const rowSum = (e.slot_10_to_1 || 0) + (e.slot_2_to_5 || 0) + (e.slot_5_to_6 || 0);
                      const field = (f: keyof MeetingActivityEntry) => (
                        <input
                          type="number"
                          min="0"
                          disabled={isLocked || loading}
                          value={(e[f] as number | null) ?? ""}
                          onChange={(ev) => handleCellChange(metric.key, f, ev.target.value)}
                          placeholder="—"
                          className={cellCls}
                        />
                      );
                      return (
                        <tr key={metric.key} className="hover:bg-slate-50/80">
                          <td className="px-4 py-2.5 font-semibold text-slate-900">
                            {metric.label}
                            <span className="ml-1.5 text-[10px] font-medium text-slate-400">
                              {metric.unit === "minutes" ? "min" : "count"}
                            </span>
                          </td>
                          <td className="p-1.5">{field("till_today")}</td>
                          <td className="bg-green-50/20 p-1.5">{field("slot_10_to_1")}</td>
                          <td className="bg-green-50/20 p-1.5">{field("slot_2_to_5")}</td>
                          <td className="bg-green-50/20 p-1.5">{field("slot_5_to_6")}</td>
                          <td className="bg-slate-50 px-3 py-2.5 text-center font-bold text-slate-900">
                            {rowSum > 0 ? (metric.unit === "minutes" ? `${rowSum} min` : rowSum) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}

        <MeetingSheet
          target={sheet}
          reportDate={reportDate}
          employeeId={employeeId}
          locked={isLocked}
          onClose={() => setSheet(null)}
          onSaved={handleSheetSaved}
        />

        {/* ── Submit ───────────────────────────────────────────────────────── */}
        <Modal
          isOpen={submitModalOpen}
          onClose={() => setSubmitModalOpen(false)}
          title="Submit Daily Meeting Report"
          description={`Finalizing meeting report for ${dateLabel}`}
        >
          <div className="space-y-4">
            <div className="rounded border border-green-200 bg-green-50 p-3 text-xs text-green-900">
              Submitting locks this day: meetings can no longer be edited.
            </div>
            <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Meetings:</span>
                <span className="font-bold text-slate-900">{meetingCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Outdoor visits:</span>
                <span className="font-bold text-slate-900">{totals.outdoorVisits}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Indoor customers:</span>
                <span className="font-bold text-slate-900">{totals.indoorCxCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total meeting time:</span>
                <span className="font-bold text-green-800">{totals.formattedTotalTime}</span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setSubmitModalOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleSubmitReport} loading={submitting}>
                Confirm & Submit
              </Button>
            </div>
          </div>
        </Modal>

        {/* ── Mobile submit bar (above bottom nav) ─────────────────────────── */}
        {!isLocked && !needsEmployee && (
          <div className="fixed bottom-14 left-0 right-0 z-30 flex items-center justify-between gap-2 border-t border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur-md sm:hidden">
            <span className="text-[11px] font-semibold text-slate-600">
              {meetingCount} meeting{meetingCount === 1 ? "" : "s"} · {totals.formattedTotalTime}
            </span>
            <Button size="sm" className="px-4 text-xs font-semibold" onClick={() => setSubmitModalOpen(true)} disabled={loading || saving}>
              <Send className="mr-1 h-3.5 w-3.5" />
              Submit
            </Button>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

export default function MeetingTimeDailyPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-500">
          Loading Meeting Activity...
        </div>
      }
    >
      <MeetingTimeDailyContent />
    </Suspense>
  );
}
