"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  Users,
  Save,
  Send,
  Lock,
  Calendar,
  Clock,
  MapPin,
  UserCheck,
  ChevronUp,
  ChevronDown,
  LayoutGrid,
  Table2,
  Briefcase,
  Layers,
  CheckCircle2,
  Cloud,
  RefreshCw,
  AlertCircle,
  Plus,
  Trash2,
  Edit2,
  Check,
  Building,
  Tent,
  FileText,
  ArrowRight,
  Play,
  Square,
  Timer,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Modal,
  Alert,
} from "@/components/ui";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { SupervisorBar } from "@/components/supervisor-bar";
import {
  EMPTY_VISITOR_COUNTS,
  VisitorCounter,
  countsFromLog,
  visitorCountsPayload,
  visitorSummary,
  type VisitorCounts,
} from "@/components/meetings/visitor-count-fields";
import {
  MEETING_METRICS,
  MeetingMetricType,
  MeetingActivityEntry,
  Report,
  OutdoorVisitLog,
  OutdoorVisitType,
} from "@/types";
import { getDhakaToday, formatReadableDate, formatMinutes, formatEmployeeId, cn } from "@/lib/utils";

/**
 * Get current time in Dhaka formatted as "hh:mm AM/PM".
 */
function getDhakaCurrentTimeStr(): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Dhaka",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch {
    return "11:00 AM";
  }
}

/**
 * Format elapsed seconds into HH:MM:SS or MM:SS.
 */
function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/**
 * Parse time string ("11:30 AM", "4:30 PM", "16:30") to minutes from midnight.
 */
function parseTimeStringToMinutes(str: string): number | null {
  if (!str) return null;
  const cleaned = str.trim().toUpperCase();
  const m = cleaned.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ampm = m[3];
  if (ampm === "PM" && h < 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  return h * 60 + min;
}

/**
 * Calculate difference in minutes between start time and end time.
 */
function calculateDuration(startStr: string, endStr: string): number {
  const m1 = parseTimeStringToMinutes(startStr);
  const m2 = parseTimeStringToMinutes(endStr);
  if (m1 !== null && m2 !== null) {
    if (m2 >= m1) return m2 - m1;
    return 24 * 60 - m1 + m2;
  }
  return 0;
}

/**
 * Determine default time slot based on current Dhaka local hour.
 */
function getDefaultDhakaSlot(): "slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6" {
  try {
    const dhakaHourStr = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Dhaka",
      hour: "numeric",
      hour12: false,
    }).format(new Date());
    const hour = parseInt(dhakaHourStr, 10);
    if (hour < 14) return "slot_10_to_1";
    if (hour < 17) return "slot_2_to_5";
    return "slot_5_to_6";
  } catch {
    return "slot_10_to_1";
  }
}

/**
 * Mobile-friendly touch stepper input with prominent up/down increaser arrows.
 */
function MobileNumberInput({
  value,
  onChange,
  onStep,
  disabled,
  placeholder = "—",
  step = 1,
  borderColor = "border-slate-300",
  arrowColor = "text-slate-600 hover:text-slate-900",
  textSize = "text-base",
}: {
  value: number | null | undefined;
  onChange: (val: string) => void;
  onStep: (delta: number) => void;
  disabled?: boolean;
  placeholder?: string;
  step?: number;
  borderColor?: string;
  arrowColor?: string;
  textSize?: string;
}) {
  return (
    <div className="relative flex items-center w-full">
      <input
        type="number"
        min="0"
        disabled={disabled}
        value={value ?? ""}
        onChange={(ev) => onChange(ev.target.value)}
        placeholder={placeholder}
        className={`w-full text-center pl-2 pr-7 py-2 ${textSize} font-bold bg-white border ${borderColor} rounded-xl focus:ring-2 focus:ring-green-600 focus:outline-none text-slate-900 shadow-2xs disabled:bg-slate-50 disabled:text-slate-500`}
      />
      <div className="absolute right-0.5 inset-y-0 flex flex-col justify-center -space-y-1">
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={(ev) => {
            ev.preventDefault();
            onStep(step);
          }}
          className={`px-1 py-0.5 ${arrowColor} hover:bg-slate-100 rounded active:scale-125 transition-all disabled:opacity-30`}
          title={`Increase by ${step}`}
          aria-label="Increase"
        >
          <ChevronUp className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={(ev) => {
            ev.preventDefault();
            onStep(-step);
          }}
          className={`px-1 py-0.5 ${arrowColor} hover:bg-slate-100 rounded active:scale-125 transition-all disabled:opacity-30`}
          title={`Decrease by ${step}`}
          aria-label="Decrease"
        >
          <ChevronDown className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
}

const METRIC_THEMES: Record<
  MeetingMetricType,
  {
    icon: typeof MapPin;
    iconBg: string;
    iconColor: string;
    badge: string;
    group: "outdoor" | "indoor" | "meetings";
  }
> = {
  outdoor_visit_count: {
    icon: MapPin,
    iconBg: "bg-emerald-100 text-emerald-800",
    iconColor: "text-emerald-700",
    badge: "bg-emerald-50 text-emerald-800 border border-emerald-200",
    group: "outdoor",
  },
  outdoor_time_minutes: {
    icon: Clock,
    iconBg: "bg-emerald-100 text-emerald-800",
    iconColor: "text-emerald-700",
    badge: "bg-emerald-50 text-emerald-800 border border-emerald-200",
    group: "outdoor",
  },
  indoor_cx_count: {
    icon: UserCheck,
    iconBg: "bg-blue-100 text-blue-800",
    iconColor: "text-blue-700",
    badge: "bg-blue-50 text-blue-800 border border-blue-200",
    group: "indoor",
  },
  indoor_cx_time_minutes: {
    icon: Clock,
    iconBg: "bg-blue-100 text-blue-800",
    iconColor: "text-blue-700",
    badge: "bg-blue-50 text-blue-800 border border-blue-200",
    group: "indoor",
  },
  mg_time_minutes: {
    icon: Briefcase,
    iconBg: "bg-amber-100 text-amber-800",
    iconColor: "text-amber-700",
    badge: "bg-amber-50 text-amber-800 border border-amber-200",
    group: "meetings",
  },
  team_meeting_time_minutes: {
    icon: Users,
    iconBg: "bg-purple-100 text-purple-800",
    iconColor: "text-purple-700",
    badge: "bg-purple-50 text-purple-800 border border-purple-200",
    group: "meetings",
  },
};

const FILTER_TABS = [
  { key: "all", label: "All Activities", count: 6 },
  { key: "outdoor", label: "Outdoor", count: 2 },
  { key: "indoor", label: "Indoor CX", count: 2 },
  { key: "meetings", label: "Meetings", count: 2 },
];

function MeetingTimeDailyContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, isAdmin, isSubAdmin } = useAuth();
  const isSupervisor = isAdmin || isSubAdmin;

  const today = getDhakaToday();
  const initialDate = searchParams.get("date") || today;
  const paramEmpId = searchParams.get("employee_id");
  const [selectedEmpId, setSelectedEmpId] = useState<number | undefined>(
    paramEmpId ? Number(paramEmpId) : undefined
  );

  useEffect(() => {
    if (paramEmpId) {
      setSelectedEmpId(Number(paramEmpId));
    }
  }, [paramEmpId]);

  const [reportDate, setReportDate] = useState<string>(initialDate);

  const handleSelectEmployee = useCallback((empId: number) => {
    setSelectedEmpId(empId);
    router.replace(`/meetings?date=${reportDate}&employee_id=${empId}`);
  }, [reportDate, router]);

  // State
  const [report, setReport] = useState<Report | null>(null);
  const isLocked = report?.is_submitted ?? false;
  const [entries, setEntries] = useState<Record<MeetingMetricType, MeetingActivityEntry>>(() => {
    const init: Record<string, MeetingActivityEntry> = {};
    for (const m of MEETING_METRICS) {
      init[m.key] = {
        metric_type: m.key,
        till_today: null,
        slot_10_to_1: null,
        slot_2_to_5: null,
        slot_5_to_6: null,
      };
    }
    return init as Record<MeetingMetricType, MeetingActivityEntry>;
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  // Auto-Save State & Timers
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "unsaved" | "saving" | "saved" | "error">("idle");
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const isInitialMount = useRef(true);
  const isDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  // View Mode: Table on PC (>= 768px), Cards on mobile (< 768px)
  const [viewMode, setViewMode] = useState<"cards" | "table">("table");
  const [hasUserSwitchedView, setHasUserSwitchedView] = useState(false);
  const [activeFilter, setActiveFilter] = useState<string>("all");

  // Quick Log Modal State (Fast 1-tap entry)
  const [isQuickModalOpen, setIsQuickModalOpen] = useState(false);
  const [quickCategory, setQuickCategory] = useState<"outdoor" | "indoor" | "team" | "mg">("indoor");
  const [quickSlot, setQuickSlot] = useState<"slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6">("slot_10_to_1");
  const [quickDuration, setQuickDuration] = useState<number>(30);
  const [quickCount, setQuickCount] = useState<number>(1);
  const [quickSaving, setQuickSaving] = useState(false);
  const [showDetailedCards, setShowDetailedCards] = useState(false);

  // Live Meeting Tracker States
  const [outdoorLogs, setOutdoorLogs] = useState<OutdoorVisitLog[]>([]);
  const [activeMeeting, setActiveMeeting] = useState<OutdoorVisitLog | null>(null);
  const [meetingActionLoading, setMeetingActionLoading] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  // Start Live Meeting Modal State
  const [isStartModalOpen, setIsStartModalOpen] = useState(false);
  const [startMeetingType, setStartMeetingType] = useState<"indoor" | "outdoor" | "fair" | "team" | "mg">("indoor");
  const [startMeetingTitle, setStartMeetingTitle] = useState<string>("");
  const [startMeetingNotes, setStartMeetingNotes] = useState<string>("");
  const [quickCounts, setQuickCounts] = useState<VisitorCounts>(EMPTY_VISITOR_COUNTS);
  // Who came to an indoor meeting: counted live, confirmed at the end, editable later
  const [liveCounts, setLiveCounts] = useState<VisitorCounts>(EMPTY_VISITOR_COUNTS);
  const liveCountsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [countsSheet, setCountsSheet] = useState<{ log: OutdoorVisitLog; mode: "end" | "edit" } | null>(null);
  const [countsDraft, setCountsDraft] = useState<VisitorCounts>(EMPTY_VISITOR_COUNTS);
  const [countsSaving, setCountsSaving] = useState(false);

  // Quick Modal Outdoor Subtype State
  const [outdoorType, setOutdoorType] = useState<"client_site" | "fair">("client_site");
  const [clientSiteName, setClientSiteName] = useState<string>("");

  // Live Timer Effect for Active In-Progress Meeting
  useEffect(() => {
    if (!activeMeeting) {
      setElapsedSeconds(0);
      return;
    }

    const updateElapsed = () => {
      if (activeMeeting.created_at) {
        const startMs = new Date(activeMeeting.created_at).getTime();
        const diff = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
        setElapsedSeconds(diff);
      } else if (activeMeeting.departure_time) {
        const nowStr = getDhakaCurrentTimeStr();
        const mins = calculateDuration(activeMeeting.departure_time, nowStr);
        setElapsedSeconds(mins * 60);
      }
    };

    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [activeMeeting]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleResize = () => {
      if (!hasUserSwitchedView) {
        const isMobile = window.innerWidth < 768;
        setViewMode(isMobile ? "cards" : "table");
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [hasUserSwitchedView]);

  // Load report & meeting entries
  const loadMeetingData = useCallback(async (dateStr: string, empId?: number) => {
    setLoading(true);
    setStatusMessage(null);
    isInitialMount.current = true;
    isDirtyRef.current = false;
    setAutoSaveStatus("idle");
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    try {
      let r: Report;
      try {
        r = await api.reports.getByDate(dateStr, empId);
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 404) {
          r = await api.reports.create(dateStr, empId);
        } else {
          throw err;
        }
      }
      setReport(r);

      const meetingData = await api.meetings.get(r.id);
      if (meetingData && meetingData.entries && meetingData.entries.length > 0) {
        const loaded: Record<string, MeetingActivityEntry> = {};
        for (const m of MEETING_METRICS) {
          const found = meetingData.entries.find((e) => e.metric_type === m.key);
          loaded[m.key] = found || {
            metric_type: m.key,
            till_today: null,
            slot_10_to_1: null,
            slot_2_to_5: null,
            slot_5_to_6: null,
          };
        }
        setEntries(loaded as Record<MeetingMetricType, MeetingActivityEntry>);
      } else {
        const reset: Record<string, MeetingActivityEntry> = {};
        for (const m of MEETING_METRICS) {
          reset[m.key] = {
            metric_type: m.key,
            till_today: null,
            slot_10_to_1: null,
            slot_2_to_5: null,
            slot_5_to_6: null,
          };
        }
        setEntries(reset as Record<MeetingMetricType, MeetingActivityEntry>);
      }

      // Fetch meeting and outdoor logs for this date & employee
      try {
        const [logs, activeM] = await Promise.all([
          api.meetings.getOutdoorLogs(dateStr, empId),
          api.meetings.getActiveMeeting(dateStr, empId),
        ]);
        setOutdoorLogs(logs);
        setActiveMeeting(activeM);
      } catch (errLogs) {
        console.warn("Could not load meeting logs:", errLogs);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({
          type: "error",
          text: "Failed to load meeting activities for this date.",
        });
      }
    } finally {
      setLoading(false);
      setTimeout(() => {
        isInitialMount.current = false;
      }, 600);
    }
  }, []);

  useEffect(() => {
    if (isSupervisor && !selectedEmpId) return;
    loadMeetingData(reportDate, isSupervisor ? selectedEmpId : undefined);
  }, [reportDate, selectedEmpId, isSupervisor, loadMeetingData]);

  const handleCellChange = (
    metricKey: MeetingMetricType,
    field: keyof MeetingActivityEntry,
    valStr: string
  ) => {
    if (report?.is_submitted) return;

    isDirtyRef.current = true;
    setAutoSaveStatus("unsaved");

    const trimmed = valStr.trim();
    const num = trimmed === "" ? null : Math.max(0, parseInt(trimmed, 10));
    setEntries((prev) => ({
      ...prev,
      [metricKey]: {
        ...prev[metricKey],
        [field]: isNaN(num as number) ? null : num,
      },
    }));
  };

  const handleStep = (
    metricKey: MeetingMetricType,
    field: keyof MeetingActivityEntry,
    delta: number
  ) => {
    if (report?.is_submitted) return;
    isDirtyRef.current = true;
    setAutoSaveStatus("unsaved");
    const current = entries[metricKey]?.[field];
    const curNum = typeof current === "number" ? current : 0;
    const next = Math.max(0, curNum + delta);
    handleCellChange(metricKey, field, String(next));
  };

  // Calculations: Separate count totals from minutes totals
  const totals = useMemo(() => {
    const getRowSum = (key: MeetingMetricType) => {
      const e = entries[key];
      if (!e) return 0;
      return (e.slot_10_to_1 || 0) + (e.slot_2_to_5 || 0) + (e.slot_5_to_6 || 0);
    };

    const outdoorVisits = getRowSum("outdoor_visit_count");
    const outdoorMinutes = getRowSum("outdoor_time_minutes");
    const indoorCxCount = getRowSum("indoor_cx_count");
    const indoorMinutes = getRowSum("indoor_cx_time_minutes");
    const mgMinutes = getRowSum("mg_time_minutes");
    const teamMeetingMinutes = getRowSum("team_meeting_time_minutes");

    const totalMeetingMinutes =
      outdoorMinutes + indoorMinutes + mgMinutes + teamMeetingMinutes;

    return {
      outdoorVisits,
      outdoorMinutes,
      indoorCxCount,
      indoorMinutes,
      mgMinutes,
      teamMeetingMinutes,
      totalMeetingMinutes,
      formattedTotalTime: formatMinutes(totalMeetingMinutes),
    };
  }, [entries]);

  const handleSaveDraft = async () => {
    if (!report) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    setSaving(true);
    setAutoSaveStatus("saving");
    setStatusMessage(null);
    try {
      const payload: MeetingActivityEntry[] = MEETING_METRICS.map(
        (m) => entries[m.key]
      );
      await api.meetings.upsert(report.id, payload);
      isDirtyRef.current = false;
      setAutoSaveStatus("saved");
      const now = new Date();
      setLastSavedTime(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      setStatusMessage({
        type: "success",
        text: "Meeting activity draft saved successfully.",
      });
    } catch (err: unknown) {
      setAutoSaveStatus("error");
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({
          type: "error",
          text: "Failed to save meeting draft. Your entries are retained.",
        });
      }
    } finally {
      setSaving(false);
    }
  };

  // Debounced Auto-Save Effect (1.5 seconds)
  useEffect(() => {
    if (isInitialMount.current || loading || !report || isLocked) return;
    if (!isDirtyRef.current) return;

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        setAutoSaveStatus("saving");
        const payload: MeetingActivityEntry[] = MEETING_METRICS.map(
          (m) => entries[m.key]
        );
        await api.meetings.upsert(report.id, payload);

        isDirtyRef.current = false;
        setAutoSaveStatus("saved");
        const now = new Date();
        setLastSavedTime(
          now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        );
      } catch (err) {
        console.error("Auto-save failed for meetings:", err);
        setAutoSaveStatus("error");
      }
    }, 1500);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [entries, report?.id, isLocked, loading]);

  // Prevent accidental loss if user leaves with unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current && !isLocked) {
        e.preventDefault();
        e.returnValue = "You have unsaved changes in your meeting report. Are you sure you want to leave?";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isLocked]);

  const handleSubmitReport = async () => {
    if (!report) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const payload: MeetingActivityEntry[] = MEETING_METRICS.map(
        (m) => entries[m.key]
      );
      await api.meetings.upsert(report.id, payload);

      const updated = await api.reports.submit(report.id);
      setReport(updated);
      isDirtyRef.current = false;
      setAutoSaveStatus("saved");
      setSubmitModalOpen(false);
      setStatusMessage({
        type: "success",
        text: "Report finalized and submitted! Meeting activities are now locked.",
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({
          type: "error",
          text: "Failed to submit report. Please review your entries.",
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Quick Log Handlers
  const handleOpenQuickModal = (
    category: "outdoor" | "indoor" | "team" | "mg" = "indoor",
    subType: "client_site" | "fair" = "client_site"
  ) => {
    setQuickCategory(category);
    setOutdoorType(subType);
    setQuickSlot(getDefaultDhakaSlot());
    setQuickDuration(category === "outdoor" ? (subType === "fair" ? 180 : 60) : category === "indoor" ? 45 : 30);
    setQuickCount(1);
    setClientSiteName("");
    setQuickCounts(EMPTY_VISITOR_COUNTS);
    setIsQuickModalOpen(true);
  };

  // Start Live Meeting (Real-time elapsed tracking)
  const handleStartLiveMeeting = async () => {
    if (isLocked) return;
    setMeetingActionLoading(true);
    try {
      const nowTime = getDhakaCurrentTimeStr();
      const defaultTitles: Record<string, string> = {
        indoor: "Indoor CX Meeting",
        outdoor: "Outdoor Client Visit",
        fair: "Fair Duty (Stall)",
        team: "Team Meeting",
        mg: "Management (MG) Meeting",
      };
      const title = startMeetingTitle.trim() || defaultTitles[startMeetingType] || "Meeting";

      const res = await api.meetings.startMeeting({
        visit_date: reportDate,
        visit_type: startMeetingType,
        title,
        departure_time: nowTime,
        notes: startMeetingNotes.trim() || undefined,
        employee_id: selectedEmpId,
      });

      setActiveMeeting(res);
      setIsStartModalOpen(false);
      setStartMeetingTitle("");
      setStartMeetingNotes("");
      setStatusMessage({
        type: "success",
        text: `Live meeting started at ${res.departure_time}! Timer is running in real time.`,
      });
      await loadMeetingData(reportDate, selectedEmpId);
    } catch (err: unknown) {
      const msg = err instanceof ApiError ? err.message : "Failed to start meeting.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setMeetingActionLoading(false);
    }
  };

  // End Live Meeting (Stops timer, calculates duration, syncs slot & quota)
  const handleEndLiveMeeting = async (counts?: VisitorCounts) => {
    if (!activeMeeting) return;
    if (liveCountsTimer.current) clearTimeout(liveCountsTimer.current);
    setMeetingActionLoading(true);
    try {
      const nowTime = getDhakaCurrentTimeStr();
      const res = await api.meetings.endMeeting({
        log_id: activeMeeting.id,
        return_time: nowTime,
        notes: "Meeting completed",
        ...(counts ? visitorCountsPayload(counts) : {}),
      });
      setActiveMeeting(null);
      setCountsSheet(null);
      const isFair = res.visit_type === "fair";
      setStatusMessage({
        type: "success",
        text: isFair
          ? `Welcome back! Fair duty recorded (${formatMinutes(res.duration_minutes)}). Marked Present & synced to report!`
          : `Meeting completed (${formatMinutes(res.duration_minutes)})! Automatically recorded & synced to your Daily Report.`,
      });
      await loadMeetingData(reportDate, selectedEmpId);
    } catch (err: unknown) {
      const msg = err instanceof ApiError ? err.message : "Failed to end meeting.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setMeetingActionLoading(false);
    }
  };

  // Alias for backward compatibility
  const handleReturnFromFair = handleEndLiveMeeting;

  // Indoor meetings ask who came before ending; others end at once
  const requestEndMeeting = () => {
    if (activeMeeting?.visit_type === "indoor") {
      setCountsDraft(liveCounts);
      setCountsSheet({ log: activeMeeting, mode: "end" });
    } else {
      void handleEndLiveMeeting();
    }
  };

  // Start the live counter from what the running meeting already has
  const activeMeetingId = activeMeeting?.id;
  useEffect(() => {
    setLiveCounts(activeMeeting ? countsFromLog(activeMeeting) : EMPTY_VISITOR_COUNTS);
    // only when a different meeting becomes active
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMeetingId]);

  // Each tap saves shortly after, so a dropped phone loses nothing
  const handleLiveCountsChange = (next: VisitorCounts) => {
    setLiveCounts(next);
    if (!activeMeeting) return;
    const id = activeMeeting.id;
    if (liveCountsTimer.current) clearTimeout(liveCountsTimer.current);
    liveCountsTimer.current = setTimeout(() => {
      api.meetings.updateVisitorCounts(id, visitorCountsPayload(next)).catch(() => {
        setStatusMessage({ type: "error", text: "Could not save who came. It will be asked again when you end the meeting." });
      });
    }, 700);
  };

  const openCountsEditor = (log: OutdoorVisitLog) => {
    setCountsDraft(countsFromLog(log));
    setCountsSheet({ log, mode: "edit" });
  };

  const handleSaveCounts = async () => {
    if (!countsSheet) return;
    setCountsSaving(true);
    try {
      await api.meetings.updateVisitorCounts(countsSheet.log.id, visitorCountsPayload(countsDraft));
      setCountsSheet(null);
      await loadMeetingData(reportDate, selectedEmpId);
    } catch (err: unknown) {
      const msg = err instanceof ApiError ? err.message : "Failed to save who came.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setCountsSaving(false);
    }
  };

  // Delete an outdoor or meeting log
  const handleDeleteOutdoorLog = async (logId: number) => {
    if (isLocked) return;
    try {
      await api.meetings.deleteOutdoorLog(logId);
      setStatusMessage({ type: "info", text: "Activity record removed." });
      await loadMeetingData(reportDate, selectedEmpId);
    } catch (err: unknown) {
      const msg = err instanceof ApiError ? err.message : "Failed to delete log.";
      setStatusMessage({ type: "error", text: msg });
    }
  };

  const handleEditActivity = (act: {
    category: "outdoor" | "indoor" | "team" | "mg";
    slotKey: "slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6";
    durationMinutes: number;
    count?: number;
  }) => {
    setQuickCategory(act.category);
    setQuickSlot(act.slotKey);
    setQuickDuration(act.durationMinutes || 30);
    setQuickCount(act.count || 1);
    setIsQuickModalOpen(true);
  };

  // Clean Save for Past Meetings
  const handleSaveQuickActivity = async () => {
    if (isLocked || !report) return;

    setQuickSaving(true);

    const visitTypeMap: Record<string, OutdoorVisitType> = {
      outdoor: outdoorType === "fair" ? "fair" : "client_site",
      indoor: "indoor",
      team: "team",
      mg: "mg",
    };
    const resolvedVisitType = visitTypeMap[quickCategory] || "indoor";
    const defaultTitleMap: Record<string, string> = {
      indoor: "Indoor CX Meeting",
      client_site: "Outdoor Client Visit",
      fair: "Fair Duty (Stall)",
      team: "Team Meeting",
      mg: "Management (MG) Meeting",
    };
    const titleToSave = clientSiteName.trim() || defaultTitleMap[resolvedVisitType] || "Meeting";

    // 1. Create completed log so it appears in the activity list
    try {
      await api.meetings.createOutdoorLog({
        visit_date: reportDate,
        visit_type: resolvedVisitType,
        title: titleToSave,
        duration_minutes: quickDuration > 0 ? quickDuration : 30,
        status: "completed",
        is_present: true,
        notes: clientSiteName ? `Topic/Client: ${clientSiteName}` : undefined,
        employee_id: selectedEmpId,
        ...(resolvedVisitType === "indoor" ? visitorCountsPayload(quickCounts) : {}),
      });
    } catch (e) {
      console.warn("Could not log activity record:", e);
    }

    // 2. Update report slots directly
    const nextEntries = { ...entries };

    if (quickCategory === "outdoor") {
      const prevCnt = nextEntries.outdoor_visit_count[quickSlot] || 0;
      const prevDur = nextEntries.outdoor_time_minutes[quickSlot] || 0;
      nextEntries.outdoor_visit_count = {
        ...nextEntries.outdoor_visit_count,
        [quickSlot]: prevCnt + 1,
      };
      nextEntries.outdoor_time_minutes = {
        ...nextEntries.outdoor_time_minutes,
        [quickSlot]: prevDur + (quickDuration > 0 ? quickDuration : 0),
      };
    } else if (quickCategory === "indoor") {
      const prevCnt = nextEntries.indoor_cx_count[quickSlot] || 0;
      const prevDur = nextEntries.indoor_cx_time_minutes[quickSlot] || 0;
      nextEntries.indoor_cx_count = {
        ...nextEntries.indoor_cx_count,
        [quickSlot]: prevCnt + 1,
      };
      nextEntries.indoor_cx_time_minutes = {
        ...nextEntries.indoor_cx_time_minutes,
        [quickSlot]: prevDur + (quickDuration > 0 ? quickDuration : 0),
      };
    } else if (quickCategory === "team") {
      const prevDur = nextEntries.team_meeting_time_minutes[quickSlot] || 0;
      nextEntries.team_meeting_time_minutes = {
        ...nextEntries.team_meeting_time_minutes,
        [quickSlot]: prevDur + (quickDuration > 0 ? quickDuration : 0),
      };
    } else if (quickCategory === "mg") {
      const prevDur = nextEntries.mg_time_minutes[quickSlot] || 0;
      nextEntries.mg_time_minutes = {
        ...nextEntries.mg_time_minutes,
        [quickSlot]: prevDur + (quickDuration > 0 ? quickDuration : 0),
      };
    }

    setEntries(nextEntries);
    isDirtyRef.current = true;
    setAutoSaveStatus("saving");

    try {
      const payload: MeetingActivityEntry[] = MEETING_METRICS.map(
        (m) => nextEntries[m.key]
      );
      await api.meetings.upsert(report.id, payload);
      isDirtyRef.current = false;
      setAutoSaveStatus("saved");
      const now = new Date();
      setLastSavedTime(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      setStatusMessage({
        type: "success",
        text: `Saved ${titleToSave} (${quickDuration}m) successfully!`,
      });
      setIsQuickModalOpen(false);
      setClientSiteName("");
      await loadMeetingData(reportDate, selectedEmpId);
    } catch (err: unknown) {
      setAutoSaveStatus("error");
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({
          type: "error",
          text: "Failed to save meeting draft. Your entries are retained.",
        });
      }
    } finally {
      setQuickSaving(false);
    }
  };

  const handleClearActivity = async (act: {
    category: "outdoor" | "indoor" | "team" | "mg";
    slotKey: "slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6";
    title: string;
    slotLabel: string;
  }) => {
    if (isLocked || !report) return;

    const nextEntries = { ...entries };

    if (act.category === "outdoor") {
      nextEntries.outdoor_visit_count = {
        ...nextEntries.outdoor_visit_count,
        [act.slotKey]: null,
      };
      nextEntries.outdoor_time_minutes = {
        ...nextEntries.outdoor_time_minutes,
        [act.slotKey]: null,
      };
    } else if (act.category === "indoor") {
      nextEntries.indoor_cx_count = {
        ...nextEntries.indoor_cx_count,
        [act.slotKey]: null,
      };
      nextEntries.indoor_cx_time_minutes = {
        ...nextEntries.indoor_cx_time_minutes,
        [act.slotKey]: null,
      };
    } else if (act.category === "team") {
      nextEntries.team_meeting_time_minutes = {
        ...nextEntries.team_meeting_time_minutes,
        [act.slotKey]: null,
      };
    } else if (act.category === "mg") {
      nextEntries.mg_time_minutes = {
        ...nextEntries.mg_time_minutes,
        [act.slotKey]: null,
      };
    }

    setEntries(nextEntries);
    isDirtyRef.current = true;
    setAutoSaveStatus("saving");

    try {
      const payload: MeetingActivityEntry[] = MEETING_METRICS.map(
        (m) => nextEntries[m.key]
      );
      await api.meetings.upsert(report.id, payload);
      isDirtyRef.current = false;
      setAutoSaveStatus("saved");
      const now = new Date();
      setLastSavedTime(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      setStatusMessage({
        type: "info",
        text: `Cleared ${act.title} for ${act.slotLabel}.`,
      });
    } catch {
      setAutoSaveStatus("error");
    }
  };

  // Day total of indoor visitors, from the logs that have a headcount
  const indoorHeadcount = useMemo(() => {
    const indoor = outdoorLogs.filter((l) => l.visit_type === "indoor" && visitorSummary(l));
    if (indoor.length === 0) return null;
    return visitorSummary({
      old_client_count: indoor.reduce((t, l) => t + (l.old_client_count ?? 0), 0),
      new_client_count: indoor.reduce((t, l) => t + (l.new_client_count ?? 0), 0),
      guest_count: indoor.reduce((t, l) => t + (l.guest_count ?? 0), 0),
    });
  }, [outdoorLogs]);

  const loggedActivities = useMemo(() => {
    const list: Array<{
      id: string;
      category: "outdoor" | "indoor" | "team" | "mg";
      title: string;
      slotKey: "slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6";
      slotLabel: string;
      durationMinutes: number;
      count?: number;
      icon: typeof MapPin;
      colorClass: string;
      badgeBg: string;
    }> = [];

    const slots: Array<{
      key: "slot_10_to_1" | "slot_2_to_5" | "slot_5_to_6";
      label: string;
    }> = [
      { key: "slot_10_to_1", label: "10am – 1pm" },
      { key: "slot_2_to_5", label: "2pm – 5pm" },
      { key: "slot_5_to_6", label: "5pm – 6pm" },
    ];

    slots.forEach((s) => {
      // Outdoor
      const outdoorMins = entries.outdoor_time_minutes?.[s.key] || 0;
      const outdoorCnt = entries.outdoor_visit_count?.[s.key] || 0;
      if (outdoorMins > 0 || outdoorCnt > 0) {
        list.push({
          id: `outdoor-${s.key}`,
          category: "outdoor",
          title: "Outdoor Client Visit",
          slotKey: s.key,
          slotLabel: s.label,
          durationMinutes: outdoorMins,
          count: outdoorCnt,
          icon: MapPin,
          colorClass: "text-emerald-700",
          badgeBg: "bg-emerald-100 text-emerald-800",
        });
      }

      // Indoor
      const indoorMins = entries.indoor_cx_time_minutes?.[s.key] || 0;
      const indoorCnt = entries.indoor_cx_count?.[s.key] || 0;
      if (indoorMins > 0 || indoorCnt > 0) {
        list.push({
          id: `indoor-${s.key}`,
          category: "indoor",
          title: "Indoor Customer Meeting",
          slotKey: s.key,
          slotLabel: s.label,
          durationMinutes: indoorMins,
          count: indoorCnt,
          icon: UserCheck,
          colorClass: "text-blue-700",
          badgeBg: "bg-blue-100 text-blue-800",
        });
      }

      // Team Meeting
      const teamMins = entries.team_meeting_time_minutes?.[s.key] || 0;
      if (teamMins > 0) {
        list.push({
          id: `team-${s.key}`,
          category: "team",
          title: "Internal Team Meeting",
          slotKey: s.key,
          slotLabel: s.label,
          durationMinutes: teamMins,
          icon: Users,
          colorClass: "text-purple-700",
          badgeBg: "bg-purple-100 text-purple-800",
        });
      }

      // MG Meeting
      const mgMins = entries.mg_time_minutes?.[s.key] || 0;
      if (mgMins > 0) {
        list.push({
          id: `mg-${s.key}`,
          category: "mg",
          title: "Management (MG) Meeting",
          slotKey: s.key,
          slotLabel: s.label,
          durationMinutes: mgMins,
          icon: Briefcase,
          colorClass: "text-amber-700",
          badgeBg: "bg-amber-100 text-amber-800",
        });
      }
    });

    return list;
  }, [entries]);

  const filteredMetrics = useMemo(() => {
    if (activeFilter === "all") return MEETING_METRICS;
    return MEETING_METRICS.filter(
      (m) => METRIC_THEMES[m.key]?.group === activeFilter
    );
  }, [activeFilter]);

  return (
    <DashboardLayout
      title="Meeting Time Daily"
      subtitle={isSupervisor ? "Supervisor Review: Monitor and audit employee customer meetings and outdoor site visits" : "Customer meetings, outdoor site visits, and team coordination tracking"}
    >
      <div className="space-y-6 pb-20 sm:pb-6">
        {/* Supervisor Review Mode Bar */}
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
        {/* ── Header Controls Card ────────────────────────────────────────── */}
        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-green-700" />
                  <span className="text-xs font-semibold text-slate-700 uppercase">Date:</span>
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => {
                      setReportDate(e.target.value);
                      const empQuery = (isSupervisor ? selectedEmpId : undefined) ? `&employee_id=${selectedEmpId}` : "";
                      router.replace(`/meetings?date=${e.target.value}${empQuery}`);
                    }}
                    className="border border-slate-300 rounded px-2.5 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-green-600 bg-white"
                  />
                </div>

                <Badge variant={isLocked ? "success" : "warning"}>
                  {isLocked ? "Finalized / Submitted" : "Draft (Editable)"}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* View Mode Toggle */}
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setHasUserSwitchedView(true);
                      setViewMode("cards");
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
                      viewMode === "cards"
                        ? "bg-white text-green-800 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                    title="Mobile-friendly card view"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Cards</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHasUserSwitchedView(true);
                      setViewMode("table");
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
                      viewMode === "table"
                        ? "bg-white text-green-800 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                    title="Desktop spreadsheet table"
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Table</span>
                  </button>
                </div>

                <div className="h-4 w-px bg-slate-200 hidden sm:block" />

                {!isLocked && (
                  <div className="hidden sm:flex items-center gap-2.5">
                    {/* Live Auto-Save Status Indicator */}
                    <div className="flex items-center">
                      {autoSaveStatus === "saving" && (
                        <span className="flex items-center gap-1.5 text-xs text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200 animate-pulse font-medium">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-600" />
                          Auto-saving...
                        </span>
                      )}
                      {autoSaveStatus === "saved" && (
                        <span className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Saved {lastSavedTime ? `at ${lastSavedTime}` : "automatically"}
                        </span>
                      )}
                      {autoSaveStatus === "unsaved" && (
                        <span className="flex items-center gap-1.5 text-xs text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                          Unsaved changes
                        </span>
                      )}
                      {autoSaveStatus === "error" && (
                        <button
                          type="button"
                          onClick={handleSaveDraft}
                          className="flex items-center gap-1.5 text-xs text-rose-700 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200 font-medium hover:bg-rose-100"
                          title="Click to retry saving"
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                          Auto-save failed (Retry)
                        </button>
                      )}
                    </div>

                    {activeMeeting ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={requestEndMeeting}
                        loading={meetingActionLoading}
                        disabled={loading}
                        className="bg-rose-600 hover:bg-rose-700 text-white font-extrabold shadow-sm flex items-center gap-1.5"
                      >
                        <Square className="w-3.5 h-3.5 fill-white" />
                        <span>End Meeting ({formatElapsed(elapsedSeconds)})</span>
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => setIsStartModalOpen(true)}
                          disabled={isLocked || loading}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs flex items-center gap-1.5"
                        >
                          <Play className="w-3.5 h-3.5 fill-white" />
                          <span>Start Meeting</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenQuickModal("indoor")}
                          disabled={isLocked || loading}
                          className="font-bold text-xs"
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" />
                          <span>Past Meeting</span>
                        </Button>
                      </>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleSaveDraft}
                      loading={saving}
                      disabled={loading}
                      title="Manual draft save fallback"
                    >
                      <Save className="w-4 h-4 mr-1.5" />
                      Save Draft
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setSubmitModalOpen(true)}
                      disabled={loading || saving}
                    >
                      <Send className="w-4 h-4 mr-1.5" />
                      Submit Report
                    </Button>
                  </div>
                )}
                {isLocked && (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded border border-emerald-200 font-medium">
                    <Lock className="w-3.5 h-3.5" />
                    Locked for Edits
                  </div>
                )}
              </div>
            </div>

            {isLocked && (
              <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600 flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  This daily report has been finalized and submitted. Editing is disabled.
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Status Feedback Alert ────────────────────────────────────────── */}
        {statusMessage && (
          <Alert
            type={statusMessage.type}
            onDismiss={() => setStatusMessage(null)}
          >
            {statusMessage.text}
          </Alert>
        )}

        {/* ── Active Meeting Live Tracker Banner (1-Tap Automatic Counting) ── */}
        {activeMeeting && (
          <div className="relative overflow-hidden bg-gradient-to-r from-emerald-800 via-teal-800 to-emerald-900 text-white p-4 sm:p-5 rounded-2xl shadow-lg border border-emerald-600/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 animate-in fade-in">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center shrink-0 shadow-inner">
                {activeMeeting.visit_type === "fair" ? (
                  <Tent className="w-6 h-6 text-amber-300 animate-pulse" />
                ) : activeMeeting.visit_type === "indoor" || activeMeeting.visit_type === "indoor_cx" ? (
                  <Building className="w-6 h-6 text-emerald-200 animate-pulse" />
                ) : activeMeeting.visit_type === "team" ? (
                  <Users className="w-6 h-6 text-indigo-200 animate-pulse" />
                ) : activeMeeting.visit_type === "mg" ? (
                  <Briefcase className="w-6 h-6 text-purple-200 animate-pulse" />
                ) : (
                  <MapPin className="w-6 h-6 text-cyan-200 animate-pulse" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-base tracking-tight">
                    {activeMeeting.title || "Live Meeting"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold bg-emerald-950/70 text-emerald-200 border border-emerald-400/40 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    Meeting In Progress
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs text-emerald-100 mt-1 flex-wrap">
                  <span>Started at <strong>{activeMeeting.departure_time || "—"}</strong></span>
                  <span>•</span>
                  <span>
                    {activeMeeting.visit_type === "indoor"
                      ? "Indoor CX"
                      : activeMeeting.visit_type === "fair"
                      ? "Fair Duty"
                      : activeMeeting.visit_type === "client_site" || activeMeeting.visit_type === "outdoor"
                      ? "Outdoor Visit"
                      : "Internal Meeting"}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3 w-full md:w-auto pt-2 sm:pt-0 border-t border-emerald-700/50 sm:border-0">
              <div className="bg-emerald-950/70 border border-emerald-500/30 px-4 py-2 rounded-xl text-center">
                <span className="text-[10px] text-emerald-300 uppercase font-bold tracking-wider block">Elapsed Time</span>
                <span className="font-mono text-xl font-black text-white tracking-widest block">
                  {formatElapsed(elapsedSeconds)}
                </span>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={requestEndMeeting}
                loading={meetingActionLoading}
                className="font-extrabold bg-white text-rose-800 hover:bg-rose-50 text-xs sm:text-sm h-11 px-5 shadow-md shrink-0 flex items-center justify-center gap-2 cursor-pointer border border-rose-200"
              >
                <Square className="w-4 h-4 fill-rose-700 text-rose-700 shrink-0" />
                <span>End Meeting</span>
              </Button>
            </div>
          </div>
        )}

        {activeMeeting?.visit_type === "indoor" && !isLocked && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3">
            <VisitorCounter label="Who came · tap as people join" value={liveCounts} onChange={handleLiveCountsChange} />
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            MOBILE APP-STYLE CARD VIEW (Optimized for fast phone data entry)
           ═══════════════════════════════════════════════════════════════════ */}
        {viewMode === "cards" && (
          <div className="space-y-4">
            {/* Unified Meeting Tracker Hero Banner */}
            <div className="bg-emerald-50 border border-emerald-200 text-slate-900 rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                  Meeting & Visit Activity Tracker
                </h3>
                <p className="text-xs text-slate-600">
                  Tap Start Meeting to track elapsed time automatically, or log past meetings quickly.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                <Button
                  type="button"
                  variant="primary"
                  disabled={isLocked}
                  onClick={() => {
                    if (!loading) setIsStartModalOpen(true);
                  }}
                  className="w-full sm:w-auto font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs text-xs sm:text-sm py-2 px-4 shrink-0 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-white text-white" />
                  <span>Start Meeting</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isLocked}
                  onClick={() => {
                    if (!loading) handleOpenQuickModal("indoor");
                  }}
                  className="w-full sm:w-auto font-bold bg-white text-slate-700 border-slate-300 hover:bg-slate-50 shadow-2xs text-xs sm:text-sm py-2 px-3.5 shrink-0 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Log Past Meeting</span>
                </Button>
              </div>
            </div>

            {/* ── Key Metric Summary Cards (Live Overview) ────────────────── */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              <Card className="p-3.5 sm:p-4">
                <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                  <MapPin className="w-3.5 h-3.5 text-green-700" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Outdoor Visits
                  </span>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {totals.outdoorVisits}
                </div>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  Duration: {formatMinutes(totals.outdoorMinutes)}
                </p>
              </Card>

              <Card className="p-3.5 sm:p-4">
                <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                  <UserCheck className="w-3.5 h-3.5 text-green-700" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Indoor Customers (CX)
                  </span>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {totals.indoorCxCount}
                </div>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  Duration: {formatMinutes(totals.indoorMinutes)}
                </p>
              </Card>

              <Card className="p-3.5 sm:p-4">
                <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                  <Users className="w-3.5 h-3.5 text-green-700" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Internal Meetings
                  </span>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {formatMinutes(totals.mgMinutes + totals.teamMeetingMinutes)}
                </div>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  MG ({totals.mgMinutes}m) + Team ({totals.teamMeetingMinutes}m)
                </p>
              </Card>

              <Card className="p-3.5 sm:p-4 bg-green-50/40 border-green-200">
                <div className="flex items-center gap-1.5 text-green-800 mb-1">
                  <Clock className="w-3.5 h-3.5 text-green-700" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Total Meeting Time
                  </span>
                </div>
                <div className="text-2xl font-extrabold text-green-900">
                  {totals.formattedTotalTime}
                </div>
                <p className="text-xs text-green-800 font-medium mt-0.5">
                  {totals.totalMeetingMinutes} total minutes today
                </p>
              </Card>
            </div>

            {/* ── Today's Meeting & Field Visit Logs ── */}
            {outdoorLogs.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-emerald-600" />
                    <span>Today's Meeting & Activity Logs ({outdoorLogs.length})</span>
{indoorHeadcount && (
                  <span className="normal-case tracking-normal font-semibold text-emerald-800">· Indoor: {indoorHeadcount}</span>
                )}
                  </span>
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => handleOpenQuickModal("indoor")}
                      className="text-xs font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Log Past Activity</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {outdoorLogs.map((log) => {
                    const isIndoor = log.visit_type === "indoor" || log.visit_type === "indoor_cx";
                    const isFair = log.visit_type === "fair";
                    const isTeam = log.visit_type === "team";
                    const isMg = log.visit_type === "mg";

                    const Icon = isFair ? Tent : isIndoor ? Building : isTeam ? Users : isMg ? Briefcase : MapPin;
                    const typeLabel = isFair ? "Fair Duty" : isIndoor ? "Indoor CX" : isTeam ? "Team Meeting" : isMg ? "Management" : "Outdoor Visit";

                    const iconColor = isFair
                      ? "bg-amber-100 text-amber-800"
                      : isIndoor
                      ? "bg-emerald-100 text-emerald-800"
                      : isTeam
                      ? "bg-indigo-100 text-indigo-800"
                      : isMg
                      ? "bg-purple-100 text-purple-800"
                      : "bg-blue-100 text-blue-800";

                    const badgeColor = isFair
                      ? "bg-amber-50 text-amber-900 border-amber-200"
                      : isIndoor
                      ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                      : isTeam
                      ? "bg-indigo-50 text-indigo-900 border-indigo-200"
                      : isMg
                      ? "bg-purple-50 text-purple-900 border-purple-200"
                      : "bg-blue-50 text-blue-900 border-blue-200";

                    return (
                      <div
                        key={log.id}
                        className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex items-center justify-between gap-3 hover:border-slate-300 transition-all"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconColor}`}>
                            <Icon className="w-4.5 h-4.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900 text-xs sm:text-sm truncate">
                                {log.title || typeLabel}
                              </span>
                              <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${badgeColor}`}>
                                <Icon className="w-3 h-3" />
                                <span>{typeLabel}</span>
                              </span>
                              {log.status === "in_progress" ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white animate-pulse">
                                  <Clock className="w-2.5 h-2.5" />
                                  <span>In Progress</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                                  <Check className="w-3 h-3 text-slate-500" />
                                  <span>Completed</span>
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500 flex-wrap">
                              {log.departure_time && (
                                <span>
                                  Start: <strong className="font-mono text-slate-700">{log.departure_time}</strong>
                                </span>
                              )}
                              {log.return_time && (
                                <span className="inline-flex items-center gap-1">
                                  <ArrowRight className="w-3 h-3 text-slate-400" />
                                  <span>End:</span> <strong className="font-mono text-slate-700">{log.return_time}</strong>
                                </span>
                              )}
                              {log.duration_minutes > 0 && (
                                <span className="inline-flex items-center gap-1 font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 text-[11px]">
                                  <Clock className="w-3 h-3 text-emerald-700" />
                                  <span>{formatMinutes(log.duration_minutes)}</span>
                                </span>
                              )}
                            {isIndoor && log.status === "completed" && (visitorSummary(log) || !isLocked) && (
                              <button
                                type="button"
                                disabled={isLocked}
                                onClick={() => openCountsEditor(log)}
                                className="mt-1 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-900 enabled:cursor-pointer enabled:hover:bg-emerald-100"
                              >
                                {visitorSummary(log) ? <Users className="w-3 h-3 text-emerald-700" /> : <Plus className="w-3 h-3 text-emerald-700" />}
                                <span>{visitorSummary(log) ?? "Who came"}</span>
                              </button>
                            )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {log.status === "in_progress" && !isLocked && (
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              onClick={requestEndMeeting}
                              loading={meetingActionLoading}
                              className="text-xs h-7.5 px-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold"
                            >
                              <Square className="w-3 h-3 fill-white mr-1" />
                              End Meeting
                            </Button>
                          )}
                          {!isLocked && (
                            <button
                              type="button"
                              onClick={() => handleDeleteOutdoorLog(log.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all cursor-pointer"
                              title="Delete log"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ── Today's Recorded Activities Stream ────────────────────────── */}
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Today's Recorded Activities ({loggedActivities.length})
                </span>
                {!isLocked && loggedActivities.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleOpenQuickModal("outdoor")}
                    className="text-xs font-bold text-green-700 hover:text-green-800 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>Add Another</span>
                  </button>
                )}
              </div>

              {loggedActivities.length === 0 ? (
                <div className="bg-white border-2 border-dashed border-slate-200 rounded-2xl p-4 sm:p-5 text-center">
                  <div className="w-10 h-10 bg-slate-100 text-slate-500 rounded-xl flex items-center justify-center mx-auto mb-2">
                    <Users className="w-5 h-5 text-slate-500" />
                  </div>
                  <h4 className="font-bold text-slate-800 text-xs sm:text-sm mb-1">No activities logged today</h4>
                  <p className="text-[11px] sm:text-xs text-slate-400 mb-3">
                    Tap below to log a visit or meeting.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={isLocked || loading}
                    onClick={() => handleOpenQuickModal("outdoor")}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl px-3.5 py-1.5"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1 stroke-[2.5]" />
                    Meeting
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5">
                  {loggedActivities.map((act) => {
                    const ActIcon = act.icon;
                    return (
                      <div
                        key={act.id}
                        className="bg-white border border-slate-200/90 rounded-2xl p-3.5 shadow-2xs flex items-center justify-between gap-3 hover:border-slate-300 transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${act.badgeBg}`}>
                            <ActIcon className={`w-5 h-5 ${act.colorClass}`} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900 text-sm truncate">
                                {act.title}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                                {act.slotLabel}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-1 text-xs text-slate-600 flex-wrap">
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/60">
                                <Clock className="w-3 h-3 text-emerald-700" />
                                <span>{formatMinutes(act.durationMinutes)} ({act.durationMinutes} min)</span>
                              </span>
                              {act.count !== undefined && (
                                <span className="inline-flex items-center gap-1 font-bold text-blue-800 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200/60">
                                  <Users className="w-3 h-3 text-blue-700" />
                                  <span>{act.count} {act.count === 1 ? "visit" : "visits"}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {!isLocked && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditActivity(act)}
                              className="p-2 text-slate-500 hover:text-green-700 hover:bg-green-50 rounded-lg transition-all"
                              title="Edit duration or slot"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClearActivity(act)}
                              className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                              title="Clear activity"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ── Collapsible Raw Detail Cards & Till Today (Power User Mode) ── */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowDetailedCards((prev) => !prev)}
                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-2xs"
              >
                <div className="flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-green-700" />
                  <span>
                    {showDetailedCards
                      ? "Hide Raw Inputs & Cumulative (Till Today)"
                      : "Need manual slot editing or cumulative inputs? Show All 6 Raw Detail Cards"}
                  </span>
                </div>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    showDetailedCards ? "rotate-180" : ""
                  }`}
                />
              </button>

              {showDetailedCards && (
                <div className="mt-4 space-y-4">
                  {/* Quick Filter Pill Buttons */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                    {FILTER_TABS.map((tab) => {
                      const isActive = activeFilter === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setActiveFilter(tab.key)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                            isActive
                              ? "bg-green-700 text-white shadow-xs"
                              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                              isActive
                                ? "bg-green-800 text-green-100"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Mobile Metric Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredMetrics.map((metric) => {
                      const e = entries[metric.key];
                      const theme = METRIC_THEMES[metric.key];
                      const Icon = theme.icon;
                      const isMinutes = metric.unit === "minutes";
                      const rowSum =
                        (e.slot_10_to_1 || 0) +
                        (e.slot_2_to_5 || 0) +
                        (e.slot_5_to_6 || 0);

                      return (
                        <div
                          key={metric.key}
                          className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden transition-all hover:border-slate-300"
                        >
                          {/* Header */}
                          <div className="p-3.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${theme.iconBg}`}
                              >
                                <Icon className={`w-4 h-4 ${theme.iconColor}`} />
                              </div>
                              <div>
                                <h3 className="font-bold text-slate-900 text-sm">
                                  {metric.label}
                                </h3>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span
                                    className={`text-[10px] font-semibold px-2 py-0.2 rounded-full ${theme.badge}`}
                                  >
                                    {isMinutes ? "Minutes" : "Count"}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                                Total Today
                              </span>
                              <span className="font-extrabold text-sm text-slate-900">
                                {rowSum > 0
                                  ? isMinutes
                                    ? `${rowSum} min`
                                    : `${rowSum}`
                                  : "—"}
                              </span>
                            </div>
                          </div>

                          <div className="p-4 space-y-4">
                            {/* Till Today (Cumulative prior entry) */}
                            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3">
                              <div>
                                <span className="text-xs font-bold text-slate-700 block">
                                  Till Today
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  {isMinutes ? "Cumulative prior minutes" : "Cumulative prior count"}
                                </span>
                              </div>
                              <div className="w-28 sm:w-32">
                                <MobileNumberInput
                                  value={e.till_today}
                                  disabled={isLocked || loading}
                                  onChange={(val) =>
                                    handleCellChange(metric.key, "till_today", val)
                                  }
                                  onStep={(delta) =>
                                    handleStep(metric.key, "till_today", delta)
                                  }
                                  placeholder="0"
                                  step={isMinutes ? 5 : 1}
                                  textSize="text-sm"
                                />
                              </div>
                            </div>

                            {/* Today's 3 Time Slots */}
                            <div>
                              <div className="flex items-center justify-between mb-2">
                                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                                  <Clock className="w-3.5 h-3.5 text-green-700" />
                                  Today's Time Slots
                                </label>
                                <span className="text-[10px] text-slate-500">
                                  {isMinutes ? "Minutes spent" : "Visits done"}
                                </span>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                {/* 10am – 1pm */}
                                <div className="bg-green-50/40 p-2 sm:p-2.5 rounded-xl border border-green-200/70 text-center flex flex-col justify-between">
                                  <span className="text-[10px] font-bold uppercase text-slate-700 block mb-1">
                                    10am – 1pm
                                  </span>
                                  <MobileNumberInput
                                    value={e.slot_10_to_1}
                                    disabled={isLocked || loading}
                                    onChange={(val) =>
                                      handleCellChange(metric.key, "slot_10_to_1", val)
                                    }
                                    onStep={(delta) =>
                                      handleStep(metric.key, "slot_10_to_1", delta)
                                    }
                                    placeholder="0"
                                    step={isMinutes ? 5 : 1}
                                    borderColor="border-green-300"
                                    arrowColor="text-green-800 hover:text-green-950"
                                    textSize="text-base"
                                  />
                                  {isMinutes && !isLocked && (
                                    <div className="flex justify-center gap-1 mt-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_10_to_1", 15)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 15 minutes"
                                      >
                                        +15m
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_10_to_1", 30)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 30 minutes"
                                      >
                                        +30m
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* 2pm – 5pm */}
                                <div className="bg-green-50/40 p-2 sm:p-2.5 rounded-xl border border-green-200/70 text-center flex flex-col justify-between">
                                  <span className="text-[10px] font-bold uppercase text-slate-700 block mb-1">
                                    2pm – 5pm
                                  </span>
                                  <MobileNumberInput
                                    value={e.slot_2_to_5}
                                    disabled={isLocked || loading}
                                    onChange={(val) =>
                                      handleCellChange(metric.key, "slot_2_to_5", val)
                                    }
                                    onStep={(delta) =>
                                      handleStep(metric.key, "slot_2_to_5", delta)
                                    }
                                    placeholder="0"
                                    step={isMinutes ? 5 : 1}
                                    borderColor="border-green-300"
                                    arrowColor="text-green-800 hover:text-green-950"
                                    textSize="text-base"
                                  />
                                  {isMinutes && !isLocked && (
                                    <div className="flex justify-center gap-1 mt-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_2_to_5", 15)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 15 minutes"
                                      >
                                        +15m
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_2_to_5", 30)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 30 minutes"
                                      >
                                        +30m
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* 5pm – 6pm */}
                                <div className="bg-green-50/40 p-2 sm:p-2.5 rounded-xl border border-green-200/70 text-center flex flex-col justify-between">
                                  <span className="text-[10px] font-bold uppercase text-slate-700 block mb-1">
                                    5pm – 6pm
                                  </span>
                                  <MobileNumberInput
                                    value={e.slot_5_to_6}
                                    disabled={isLocked || loading}
                                    onChange={(val) =>
                                      handleCellChange(metric.key, "slot_5_to_6", val)
                                    }
                                    onStep={(delta) =>
                                      handleStep(metric.key, "slot_5_to_6", delta)
                                    }
                                    placeholder="0"
                                    step={isMinutes ? 5 : 1}
                                    borderColor="border-green-300"
                                    arrowColor="text-green-800 hover:text-green-950"
                                    textSize="text-base"
                                  />
                                  {isMinutes && !isLocked && (
                                    <div className="flex justify-center gap-1 mt-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_5_to_6", 15)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 15 minutes"
                                      >
                                        +15m
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleStep(metric.key, "slot_5_to_6", 30)
                                        }
                                        className="text-[9px] font-bold px-1.5 py-0.5 bg-green-100/80 hover:bg-green-200 text-green-900 rounded active:scale-95 transition-all"
                                        title="Add 30 minutes"
                                      >
                                        +30m
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Card Footer: Summary of this metric */}
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                              <span className="text-slate-500 font-medium">
                                {isMinutes ? "Today's Duration:" : "Today's Visits:"}
                              </span>
                              <span className="font-extrabold text-green-950 bg-green-50 px-2.5 py-1 rounded-lg border border-green-200">
                                {isMinutes
                                  ? `${rowSum} min (${formatMinutes(rowSum)})`
                                  : `${rowSum} visits`}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            PC SPREADSHEET TABLE VIEW (Unchanged, Excel-style for desktop)
           ═══════════════════════════════════════════════════════════════════ */}
        {viewMode === "table" && (
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-green-700" />
                  Meeting Time Daily Breakdown
                </CardTitle>
                <span className="text-xs text-slate-500">
                  {formatReadableDate(reportDate)}
                </span>
              </div>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/70 border-b border-slate-200 text-slate-700 text-[11px] font-semibold">
                    <th className="py-2.5 px-4 min-w-[220px]">Activity Metric</th>
                    <th className="py-2.5 px-3 text-center w-28">Unit</th>
                    <th className="py-2.5 px-3 text-center w-28">Till Today</th>
                    <th className="py-2.5 px-3 text-center w-28 bg-green-50/50">10am – 1pm</th>
                    <th className="py-2.5 px-3 text-center w-28 bg-green-50/50">2pm – 5pm</th>
                    <th className="py-2.5 px-3 text-center w-28 bg-green-50/50">5pm – 6pm</th>
                    <th className="py-2.5 px-3 text-center w-28 bg-slate-50 font-bold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {MEETING_METRICS.map((metric) => {
                    const e = entries[metric.key];
                    const rowSum =
                      (e.slot_10_to_1 || 0) +
                      (e.slot_2_to_5 || 0) +
                      (e.slot_5_to_6 || 0);

                    return (
                      <tr
                        key={metric.key}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {metric.label}
                        </td>

                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                              metric.unit === "minutes"
                                ? "bg-green-50 text-green-800 border border-green-200"
                                : "bg-slate-100 text-slate-700 border border-slate-200"
                            }`}
                          >
                            {metric.unit === "minutes" ? "Minutes" : "Count"}
                          </span>
                        </td>

                        {/* Till Today */}
                        <td className="p-1.5 text-center">
                          <input
                            type="number"
                            min="0"
                            disabled={isLocked || loading}
                            value={e.till_today ?? ""}
                            onChange={(ev) =>
                              handleCellChange(metric.key, "till_today", ev.target.value)
                            }
                            placeholder="—"
                            className="w-full text-center py-1 border border-slate-300 rounded text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-green-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                          />
                        </td>

                        {/* 10 AM to 1 PM */}
                        <td className="p-1.5 text-center bg-green-50/20">
                          <input
                            type="number"
                            min="0"
                            disabled={isLocked || loading}
                            value={e.slot_10_to_1 ?? ""}
                            onChange={(ev) =>
                              handleCellChange(metric.key, "slot_10_to_1", ev.target.value)
                            }
                            placeholder="—"
                            className="w-full text-center py-1 border border-slate-300 rounded text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-green-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                          />
                        </td>

                        {/* 2 PM to 5 PM */}
                        <td className="p-1.5 text-center bg-green-50/20">
                          <input
                            type="number"
                            min="0"
                            disabled={isLocked || loading}
                            value={e.slot_2_to_5 ?? ""}
                            onChange={(ev) =>
                              handleCellChange(metric.key, "slot_2_to_5", ev.target.value)
                            }
                            placeholder="—"
                            className="w-full text-center py-1 border border-slate-300 rounded text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-green-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                          />
                        </td>

                        {/* 5 PM to 6 PM */}
                        <td className="p-1.5 text-center bg-green-50/20">
                          <input
                            type="number"
                            min="0"
                            disabled={isLocked || loading}
                            value={e.slot_5_to_6 ?? ""}
                            onChange={(ev) =>
                              handleCellChange(metric.key, "slot_5_to_6", ev.target.value)
                            }
                            placeholder="—"
                            className="w-full text-center py-1 border border-slate-300 rounded text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:ring-1 focus:ring-green-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                          />
                        </td>

                        {/* Row Total */}
                        <td className="py-2.5 px-3 text-center font-bold text-slate-900 bg-slate-50">
                          {rowSum > 0
                            ? metric.unit === "minutes"
                              ? `${rowSum} min`
                              : rowSum
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* ── Today's Meeting & Activity Logs (Table View) ── */}
        {viewMode === "table" && outdoorLogs.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-emerald-600" />
                <span>Today's Meeting & Activity Logs ({outdoorLogs.length})</span>
{indoorHeadcount && (
                  <span className="normal-case tracking-normal font-semibold text-emerald-800">· Indoor: {indoorHeadcount}</span>
                )}
              </span>
              {!isLocked && (
                <button
                  type="button"
                  onClick={() => handleOpenQuickModal("indoor")}
                  className="text-xs font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Log Past Activity</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {outdoorLogs.map((log) => {
                const isIndoor = log.visit_type === "indoor" || log.visit_type === "indoor_cx";
                const isFair = log.visit_type === "fair";
                const isTeam = log.visit_type === "team";
                const isMg = log.visit_type === "mg";

                const Icon = isFair ? Tent : isIndoor ? Building : isTeam ? Users : isMg ? Briefcase : MapPin;
                const typeLabel = isFair ? "Fair Duty" : isIndoor ? "Indoor CX" : isTeam ? "Team Meeting" : isMg ? "Management" : "Outdoor Visit";

                const iconColor = isFair
                  ? "bg-amber-100 text-amber-800"
                  : isIndoor
                  ? "bg-emerald-100 text-emerald-800"
                  : isTeam
                  ? "bg-indigo-100 text-indigo-800"
                  : isMg
                  ? "bg-purple-100 text-purple-800"
                  : "bg-blue-100 text-blue-800";

                const badgeColor = isFair
                  ? "bg-amber-50 text-amber-900 border-amber-200"
                  : isIndoor
                  ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                  : isTeam
                  ? "bg-indigo-50 text-indigo-900 border-indigo-200"
                  : isMg
                  ? "bg-purple-50 text-purple-900 border-purple-200"
                  : "bg-blue-50 text-blue-900 border-blue-200";

                return (
                  <div
                    key={log.id}
                    className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconColor}`}>
                        <Icon className="w-4.5 h-4.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-xs truncate">
                            {log.title || typeLabel}
                          </span>
                          <span className={`inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${badgeColor}`}>
                            <Icon className="w-2.5 h-2.5" />
                            <span>{typeLabel}</span>
                          </span>
                          {log.status === "in_progress" ? (
                            <span className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-600 text-white animate-pulse">
                              <Clock className="w-2.5 h-2.5" />
                              <span>In Progress</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                              <Check className="w-2.5 h-2.5 text-slate-500" />
                              <span>Completed</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500 flex-wrap">
                          {log.departure_time && (
                            <span>
                              Start: <strong className="font-mono text-slate-700">{log.departure_time}</strong>
                            </span>
                          )}
                          {log.return_time && (
                            <span className="inline-flex items-center gap-1">
                              <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                              <span>End:</span> <strong className="font-mono text-slate-700">{log.return_time}</strong>
                            </span>
                          )}
                          {log.duration_minutes > 0 && (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded border border-emerald-200 text-[10px]">
                              <Clock className="w-2.5 h-2.5 text-emerald-700" />
                              <span>{formatMinutes(log.duration_minutes)}</span>
                            </span>
                          )}
                        {isIndoor && log.status === "completed" && (visitorSummary(log) || !isLocked) && (
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => openCountsEditor(log)}
                            className="mt-1 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 enabled:cursor-pointer enabled:hover:bg-emerald-100"
                          >
                            {visitorSummary(log) ? <Users className="w-3 h-3 text-emerald-700" /> : <Plus className="w-3 h-3 text-emerald-700" />}
                            <span>{visitorSummary(log) ?? "Who came"}</span>
                          </button>
                        )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {log.status === "in_progress" && !isLocked && (
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          onClick={requestEndMeeting}
                          loading={meetingActionLoading}
                          className="text-xs h-7 px-2 bg-rose-600 hover:bg-rose-700 text-white font-bold"
                        >
                          <Square className="w-3 h-3 fill-white mr-1" />
                          End Meeting
                        </Button>
                      )}
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOutdoorLog(log.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-all cursor-pointer"
                          title="Delete record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Key Metric Summary Cards (Shown for Table View) ─────────────── */}
        {viewMode === "table" && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                <MapPin className="w-3.5 h-3.5 text-green-700" />
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Outdoor Visits
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {totals.outdoorVisits}
              </div>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                Duration: {formatMinutes(totals.outdoorMinutes)}
              </p>
            </Card>

            <Card className="p-4">
              <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                <UserCheck className="w-3.5 h-3.5 text-green-700" />
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Indoor Customers (CX)
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {totals.indoorCxCount}
              </div>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                Duration: {formatMinutes(totals.indoorMinutes)}
              </p>
            </Card>

            <Card className="p-4">
              <div className="flex items-center gap-1.5 text-slate-700 mb-1">
                <Users className="w-3.5 h-3.5 text-green-700" />
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Internal Meetings
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {formatMinutes(totals.mgMinutes + totals.teamMeetingMinutes)}
              </div>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                MG ({totals.mgMinutes}m) + Team ({totals.teamMeetingMinutes}m)
              </p>
            </Card>

            <Card className="p-4 bg-green-50/40 border-green-200">
              <div className="flex items-center gap-1.5 text-green-800 mb-1">
                <Clock className="w-3.5 h-3.5 text-green-700" />
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Total Meeting Time
                </span>
              </div>
              <div className="text-2xl font-extrabold text-green-900">
                {totals.formattedTotalTime}
              </div>
              <p className="text-xs text-green-800 font-medium mt-0.5">
                {totals.totalMeetingMinutes} total minutes today
              </p>
            </Card>
          </div>
        )}

        {/* ── Start Live Meeting Modal (Clean 1-Step) ──────────────────────── */}
        <Modal
          isOpen={isStartModalOpen}
          onClose={() => setIsStartModalOpen(false)}
          title="Start Live Meeting Tracker"
          description="Select meeting type. The live timer will start and run in the background."
          maxWidth="max-w-md"
        >
          <div className="space-y-4 pt-1">
            {/* 1. Meeting Type Selector */}
            <div>
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                1. Select Meeting Type
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  {
                    key: "indoor" as const,
                    title: "Indoor CX Meeting",
                    desc: "Client visited office",
                    icon: Building,
                    color: "text-emerald-700",
                    bg: "bg-emerald-50",
                    border: "border-emerald-200",
                    activeBg: "bg-emerald-100/90 border-emerald-600 text-emerald-950 ring-2 ring-emerald-600/30",
                  },
                  {
                    key: "outdoor" as const,
                    title: "Outdoor Client Visit",
                    desc: "Site / client location",
                    icon: MapPin,
                    color: "text-blue-700",
                    bg: "bg-blue-50",
                    border: "border-blue-200",
                    activeBg: "bg-blue-100/90 border-blue-600 text-blue-950 ring-2 ring-blue-600/30",
                  },
                  {
                    key: "fair" as const,
                    title: "Fair Duty (Stall)",
                    desc: "Housing fair / stall duty",
                    icon: Tent,
                    color: "text-amber-700",
                    bg: "bg-amber-50",
                    border: "border-amber-200",
                    activeBg: "bg-amber-100/90 border-amber-600 text-amber-950 ring-2 ring-amber-600/30",
                  },
                  {
                    key: "team" as const,
                    title: "Team Meeting",
                    desc: "Internal staff sync / briefing",
                    icon: Users,
                    color: "text-indigo-700",
                    bg: "bg-indigo-50",
                    border: "border-indigo-200",
                    activeBg: "bg-indigo-100/90 border-indigo-600 text-indigo-950 ring-2 ring-indigo-600/30",
                  },
                  {
                    key: "mg" as const,
                    title: "Management (MG)",
                    desc: "Meeting with HOD / Management",
                    icon: Briefcase,
                    color: "text-purple-700",
                    bg: "bg-purple-50",
                    border: "border-purple-200",
                    activeBg: "bg-purple-100/90 border-purple-600 text-purple-950 ring-2 ring-purple-600/30",
                  },
                ].map((item) => {
                  const isSelected = startMeetingType === item.key;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setStartMeetingType(item.key)}
                      className={`p-2.5 rounded-xl border text-left flex items-start gap-2.5 transition-all cursor-pointer ${
                        isSelected ? item.activeBg : `${item.bg} ${item.border} hover:opacity-90`
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-white shadow-2xs ${item.color}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs text-slate-900 leading-tight">
                            {item.title}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0 stroke-[3] ml-1" />}
                        </div>
                        <span className="text-[10px] text-slate-500 leading-tight block mt-0.5">
                          {item.desc}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Client / Project Site / Topic */}
            <div>
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-1">
                2. Client / Project Site / Topic
              </label>
              <input
                type="text"
                placeholder={
                  startMeetingType === "indoor"
                    ? "e.g. Mr. Rahman / Project Discussion"
                    : startMeetingType === "fair"
                    ? "e.g. REHAB Housing Fair - Stall 4B"
                    : startMeetingType === "team"
                    ? "e.g. Daily Morning Sales Sync"
                    : startMeetingType === "mg"
                    ? "e.g. Monthly Review with Management"
                    : "e.g. Uttara Project Site / Mr. Karim"
                }
                value={startMeetingTitle}
                onChange={(e) => setStartMeetingTitle(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
              />
            </div>

            {/* Time notification pill */}
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium">
                <Clock className="w-3.5 h-3.5 text-emerald-700" />
                Starting at:
              </span>
              <span className="font-mono font-bold text-emerald-950">
                {getDhakaCurrentTimeStr()} (Dhaka)
              </span>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsStartModalOpen(false)}
                disabled={meetingActionLoading}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleStartLiveMeeting}
                loading={meetingActionLoading}
                className="font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-5 cursor-pointer flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>Start Meeting Now</span>
              </Button>
            </div>
          </div>
        </Modal>

        {/* ── Quick Log (Past Meeting) Modal ─────────────────────────────── */}
        <Modal
          isOpen={isQuickModalOpen}
          onClose={() => setIsQuickModalOpen(false)}
          title="Quick Log Past Meeting / Visit"
          description={`Record a past meeting or visit for ${formatReadableDate(reportDate)}`}
          maxWidth="max-w-md"
        >
          <div className="space-y-4 pt-1">
            {/* 1. Activity Type */}
            <div>
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                1. Select Meeting Type
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { key: "indoor" as const, title: "Indoor CX", desc: "Office client visit", icon: Building },
                  { key: "outdoor" as const, title: "Outdoor Visit", desc: "Site / client location", icon: MapPin },
                  { key: "fair" as const, title: "Fair Duty", desc: "Stall duty", icon: Tent },
                  { key: "team" as const, title: "Team Meeting", desc: "Internal sync", icon: Users },
                  { key: "mg" as const, title: "Management", desc: "HOD / MG", icon: Briefcase },
                ].map((item) => {
                  const isSelected =
                    item.key === "fair"
                      ? quickCategory === "outdoor" && outdoorType === "fair"
                      : item.key === "outdoor"
                      ? quickCategory === "outdoor" && outdoorType === "client_site"
                      : quickCategory === item.key;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        if (item.key === "fair") {
                          setQuickCategory("outdoor");
                          setOutdoorType("fair");
                        } else if (item.key === "outdoor") {
                          setQuickCategory("outdoor");
                          setOutdoorType("client_site");
                        } else {
                          setQuickCategory(item.key);
                        }
                      }}
                      className={cn(
                        "p-2.5 rounded-xl border text-left flex items-start gap-2 transition-all cursor-pointer",
                        isSelected
                          ? "bg-emerald-50 border-emerald-600 ring-2 ring-emerald-600/20 text-emerald-950 font-bold"
                          : "bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100"
                      )}
                    >
                      <div className="w-7 h-7 rounded-lg bg-white shadow-2xs flex items-center justify-center shrink-0 text-emerald-700">
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <span className="block text-xs font-bold truncate leading-tight">{item.title}</span>
                        <span className="block text-[10px] text-slate-500 mt-0.5 leading-tight">{item.desc}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Duration */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  2. Duration
                </label>
                <span className="text-xs font-extrabold text-emerald-700">
                  {formatMinutes(quickDuration)} ({quickDuration} min)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[15, 30, 45, 60, 90, 120, 180].map((mins) => {
                  const isSelected = quickDuration === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setQuickDuration(mins)}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                        isSelected
                          ? "bg-emerald-700 text-white shadow-2xs"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      )}
                    >
                      {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Shift / Time Slot */}
            <div>
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-1.5">
                3. Shift / Time Slot
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { key: "slot_10_to_1" as const, label: "10am – 1pm", period: "Morning" },
                  { key: "slot_2_to_5" as const, label: "2pm – 5pm", period: "Afternoon" },
                  { key: "slot_5_to_6" as const, label: "5pm – 6pm", period: "Evening" },
                ].map((s) => {
                  const isSelected = quickSlot === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setQuickSlot(s.key)}
                      className={cn(
                        "py-2 px-2 rounded-xl text-center border text-xs font-bold transition-all cursor-pointer",
                        isSelected
                          ? "bg-emerald-800 text-white border-emerald-800 shadow-xs ring-2 ring-emerald-600/30"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      )}
                    >
                      <span className="block text-[10px] opacity-75 uppercase font-medium">{s.period}</span>
                      <span className="block mt-0.5">{s.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Client / Site / Topic Name */}
            <div>
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-1">
                4. Client / Site / Topic
              </label>
              <input
                type="text"
                placeholder="e.g. Mr. Rahman / Uttara Site"
                value={clientSiteName}
                onChange={(e) => setClientSiteName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
              />
            </div>

            {quickCategory === "indoor" && (
              <VisitorCounter label="5. Who came" value={quickCounts} onChange={setQuickCounts} />
            )}

            {/* Summary */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs flex items-center justify-between text-slate-700">
              <span className="text-slate-500">Summary:</span>
              <span className="font-bold text-slate-900">
                {quickCategory === "outdoor" && outdoorType === "fair"
                  ? "Fair Duty"
                  : quickCategory === "outdoor"
                  ? "Outdoor Visit"
                  : quickCategory === "indoor"
                  ? "Indoor CX"
                  : quickCategory === "team"
                  ? "Team Meeting"
                  : "Management (MG)"}
                {" · "}
                {quickSlot === "slot_10_to_1" ? "10am–1pm" : quickSlot === "slot_2_to_5" ? "2pm–5pm" : "5pm–6pm"}
                {" · "}
                {formatMinutes(quickDuration)}
              </span>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsQuickModalOpen(false)}
                disabled={quickSaving}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleSaveQuickActivity}
                loading={quickSaving}
                className="font-bold bg-emerald-700 hover:bg-emerald-800 text-white px-5 cursor-pointer flex items-center gap-1.5"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Save & Record Activity</span>
              </Button>
            </div>
          </div>
        </Modal>

        {/* ── Who came: confirm at end / edit later ─────────────────────── */}
        <Modal
          isOpen={countsSheet !== null}
          onClose={() => setCountsSheet(null)}
          title={countsSheet?.mode === "end" ? "Who came?" : "Edit who came"}
          description={countsSheet?.log.title || "Indoor CX Meeting"}
          maxWidth="max-w-sm"
        >
          <div className="space-y-4 pt-1">
            <VisitorCounter value={countsDraft} onChange={setCountsDraft} disabled={meetingActionLoading || countsSaving} />
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
              {countsSheet?.mode === "end" ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => handleEndLiveMeeting()} disabled={meetingActionLoading}>
                    Skip
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleEndLiveMeeting(countsDraft)}
                    loading={meetingActionLoading}
                    className="font-bold bg-rose-600 hover:bg-rose-700 text-white px-5"
                  >
                    Save & End
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" onClick={() => setCountsSheet(null)} disabled={countsSaving}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleSaveCounts}
                    loading={countsSaving}
                    className="font-bold bg-emerald-700 hover:bg-emerald-800 text-white px-5"
                  >
                    Save
                  </Button>
                </>
              )}
            </div>
          </div>
        </Modal>

        {/* ── Submit Modal ─────────────────────────────────────────────────── */}
        <Modal
          isOpen={submitModalOpen}
          onClose={() => setSubmitModalOpen(false)}
          title="Submit Daily Meeting Activity Report"
          description={`Finalizing meeting report for ${formatReadableDate(reportDate)}`}
        >
          <div className="space-y-4">
            <div className="p-3 bg-green-50 border border-green-200 rounded text-xs text-green-900">
              Submitting will lock this report permanently. Make sure your outdoor visits and customer hours are exact.
            </div>

            <div className="bg-slate-50 p-3 rounded border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Outdoor Visits:</span>
                <span className="font-bold text-slate-900">{totals.outdoorVisits}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Indoor Customers:</span>
                <span className="font-bold text-slate-900">{totals.indoorCxCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Meeting Time:</span>
                <span className="font-bold text-green-800">{totals.formattedTotalTime}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSubmitModalOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleSubmitReport}
                loading={submitting}
              >
                Confirm & Submit Report
              </Button>
            </div>
          </div>
        </Modal>

        {/* ── Mobile Sticky Bottom Action Bar (Sits above bottom nav) ──────────────── */}
        {!isLocked && (
          <div className="sm:hidden fixed bottom-14 left-0 right-0 p-3 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-lg z-30 flex items-center justify-between gap-2">
            {/* Mobile Auto-Save Status */}
            <div className="shrink-0">
              {autoSaveStatus === "saving" && (
                <span className="flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 animate-pulse">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-amber-600" />
                  Saving
                </span>
              )}
              {autoSaveStatus === "saved" && (
                <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                  Saved
                </span>
              )}
              {autoSaveStatus === "unsaved" && (
                <span className="flex items-center gap-1 text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  Unsaved
                </span>
              )}
              {autoSaveStatus === "error" && (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200"
                >
                  <AlertCircle className="w-2.5 h-2.5 text-rose-600" />
                  Retry
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-1 justify-end">
              <Button
                variant="primary"
                size="sm"
                className="font-bold text-xs px-3 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => handleOpenQuickModal("outdoor")}
                disabled={loading || saving}
              >
                <Plus className="w-3.5 h-3.5 mr-1 stroke-[2.5]" />
                Log
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="font-semibold text-xs px-2.5"
                onClick={handleSaveDraft}
                loading={saving}
                disabled={loading}
                title="Manual draft save fallback"
              >
                <Save className="w-3.5 h-3.5 mr-1" />
                Save
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="font-semibold text-xs px-3"
                onClick={() => setSubmitModalOpen(true)}
                disabled={loading || saving}
              >
                <Send className="w-3.5 h-3.5 mr-1" />
                Submit
              </Button>
            </div>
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
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500">
          Loading Meeting Activity...
        </div>
      }
    >
      <MeetingTimeDailyContent />
    </Suspense>
  );
}
