/**
 * Centralized API client for Sunset Group FastAPI backend.
 */

import {
  AuthTokenResponse,
  CallActivityEntry,
  CallActivityResponse,
  CarryForwardInfo,
  DashboardSummary,
  DailyTarget,
  MeetingActivityEntry,
  MeetingActivityResponse,
  Report,
  SalesCollectionEntry,
  SalesCollectionResponse,
  QuickEntryPayload,
  QuickEntryResult,
  LeadPaymentItem,
  CommitmentPipelineResponse,
  SystemSetting,
  User,
  UserRole,
  RemindersResponse,
  PerformanceLeaderboardResponse,
  FinancialTrendResponse,
  Notice,
  PerformanceCollectionReportResponse,
  BulkUploadEmployeesResponse,
  MilestoneCheckpointsBulkSaveRequest,
  MilestoneCheckpointRead,
  CustomerDetailResponse,
  ExecutiveCollectionReportResponse,
  Team,
  WorkflowLead,
  LeadCallLog,
  LeadSummaryResponse,
  LeadCallOutcomePayload,
  CreateLeadPayload,
  LeadDelegatePayload,
  BulkLeadDelegatePayload,
  BulkRevokeDelegatePayload,
  LeadTransferPreview,
  LeadTransferPayload,
  LeadTransferResponse,
  LeadTransferLog,
  LeadPipelineSummaryResponse,
  LeadOnboardResponse,
  OnboardedLeadsListResponse,
  CrmPipelineSummaryResponse,
  OutdoorVisitLog,
  FairStartPayload,
  FairReturnPayload,
  MeetingStartPayload,
  MeetingEndPayload,
  OutdoorVisitCreatePayload,
  OutdoorVisitUpdatePayload,
  MeetingCustomersResponse,
  HierarchyImportResult,
} from "@/types";
import type { MeetingReportResponse } from "@/types/meeting-report";
import type {
  MonthlyTrackerResponse,
  TrackerInputsResponse,
  TrackerInputsSave,
} from "@/types/monthly-tracker";
import type { CallLogFilters, CallLogListResponse } from "@/types/call-logs";
import type { AppCallItem, AppReportResponse, AppUsageItem } from "@/types/app-activity";
import type { CrmSyncResult, CrmSyncStatus } from "@/types/crm-assignment";
import type {
  Fair,
  FairLeadDetail,
  FairLeadsCreated,
  FairLeadsList,
  FairPayload,
  FairReport,
  PhoneCheckResult,
} from "@/types/fair";
import type { JunkLeadsResponse, LeadExchangeRun, LeadExchangeSummary } from "@/types/lead-exchange";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000/api/v1";
/** The backend's public base URL (shown to admins, e.g. for the CRM meeting feed) */
export const API_BASE_URL = API_BASE;

export interface MeetingFeedStatus {
  configured: boolean;
  /** last 4 characters of the key */
  hint: string | null;
  updated_at: string | null;
}

class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

// Token storage in browser (syncs across tabs via localStorage, with sessionStorage fallback)
let memoryToken: string | null = null;

export const setAccessToken = (token: string | null) => {
  memoryToken = token;
  if (typeof window !== "undefined") {
    if (token) {
      sessionStorage.setItem("sunset_access_token", token);
      try {
        localStorage.setItem("sunset_access_token", token);
      } catch {
        // ignore quota/storage restrictions
      }
    } else {
      sessionStorage.removeItem("sunset_access_token");
      try {
        localStorage.removeItem("sunset_access_token");
      } catch {
        // ignore
      }
    }
  }
};

export const getAccessToken = (): string | null => {
  if (memoryToken) return memoryToken;
  if (typeof window !== "undefined") {
    return (
      sessionStorage.getItem("sunset_access_token") ||
      localStorage.getItem("sunset_access_token")
    );
  }
  return null;
};

let refreshPromise: Promise<string | null> | null = null;

/** Fired when a request is refused and the session cannot be refreshed (password changed, signed out elsewhere). */
export const SESSION_EXPIRED_EVENT = "sunset:session-expired";

export async function performTokenRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const url = `${API_BASE}/auth/refresh`;
      const res = await fetch(url, {
        method: "POST",
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await res.json()) as AuthTokenResponse;
      if (data?.access_token) {
        setAccessToken(data.access_token);
        return data.access_token;
      }
      setAccessToken(null);
      return null;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAccessToken();
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE}${endpoint}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      credentials: "include", // For refresh cookie
    });
  } catch (err: unknown) {
    throw new ApiError(0, "Unable to reach the server. Please check your network connection.", err);
  }

  // Automatic 401 Token Refresh Interceptor:
  // If request failed with 401 and is not already a login or refresh request,
  // attempt to refresh the token using HttpOnly cookie and replay the request.
  if (
    response.status === 401 &&
    !endpoint.startsWith("/auth/login") &&
    !endpoint.startsWith("/auth/refresh")
  ) {
    const newToken = await performTokenRefresh();
    if (!newToken && typeof window !== "undefined") {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    if (newToken) {
      const retryHeaders: Record<string, string> = {
        ...headers,
        Authorization: `Bearer ${newToken}`,
      };
      let retryResponse: Response;
      try {
        retryResponse = await fetch(url, {
          ...options,
          headers: retryHeaders,
          credentials: "include",
        });
      } catch (err: unknown) {
        throw new ApiError(0, "Unable to reach the server. Please check your network connection.", err);
      }

      if (retryResponse.status === 204) {
        return {} as T;
      }

      let retryData: unknown;
      try {
        retryData = await retryResponse.json();
      } catch {
        retryData = null;
      }

      if (retryResponse.ok) {
        return retryData as T;
      }

      let retryErrorMessage = `Request failed with status ${retryResponse.status}`;
      if (retryData && typeof retryData === "object") {
        const errObj = retryData as { detail?: unknown; message?: string };
        if (typeof errObj.detail === "string") {
          retryErrorMessage = errObj.detail;
        } else if (errObj.message) {
          retryErrorMessage = errObj.message;
        }
      }
      throw new ApiError(retryResponse.status, retryErrorMessage, retryData);
    }
  }

  if (response.status === 204) {
    return {} as T;
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    let errorMessage = `Request failed with status ${response.status}`;
    if (data && typeof data === "object") {
      const errObj = data as { detail?: unknown; message?: string };
      if (typeof errObj.detail === "string") {
        errorMessage = errObj.detail;
      } else if (Array.isArray(errObj.detail)) {
        // FastAPI validation error list
        errorMessage = errObj.detail
          .map((item: { loc?: string[]; msg?: string }) => {
            const field = item.loc ? item.loc.slice(1).join(".") : "";
            return `${field ? field + ": " : ""}${item.msg}`;
          })
          .join(" | ");
      } else if (errObj.message) {
        errorMessage = errObj.message;
      }
    }
    throw new ApiError(response.status, errorMessage, data);
  }

  return data as T;
}

function normalizeReport(raw: Record<string, unknown>): Report {
  const employeeObj =
    raw.employee && typeof raw.employee === "object"
      ? (raw.employee as Record<string, unknown>)
      : null;

  const resolvedName =
    typeof raw.employee_name === "string" && raw.employee_name.trim()
      ? raw.employee_name.trim()
      : employeeObj && typeof employeeObj.full_name === "string" && employeeObj.full_name.trim()
      ? employeeObj.full_name.trim()
      : employeeObj && typeof employeeObj.username === "string" && employeeObj.username.trim()
      ? employeeObj.username.trim()
      : undefined;

  return {
    id: Number(raw.id),
    employee_id: Number(raw.employee_id),
    report_date: String(raw.report_date),
    is_submitted: raw.status === "submitted" || !!raw.is_submitted,
    status: String(raw.status || "draft"),
    submitted_at: raw.submitted_at ? String(raw.submitted_at) : null,
    created_at: String(raw.created_at || ""),
    updated_at: String(raw.updated_at || ""),
    employee_name: resolvedName,
    notes: typeof raw.notes === "string" ? raw.notes : null,
  };
}

/** The server sends money as text ("200000.00"); totals need numbers */
function withAmount<T extends { amount: number }>(e: T): T {
  return { ...e, amount: Number(e.amount) || 0 };
}

export const api = {
  auth: {
    login: async (username: string, password: string): Promise<AuthTokenResponse> => {
      const res = await request<AuthTokenResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      setAccessToken(res.access_token);
      return res;
    },
    logout: async (): Promise<void> => {
      try {
        await request<void>("/auth/logout", { method: "POST" });
      } finally {
        setAccessToken(null);
      }
    },
    me: async (): Promise<User> => {
      return request<User>("/auth/me");
    },
    changePassword: async (
      current_password: string,
      new_password: string
    ): Promise<{ message: string }> => {
      return request<{ message: string }>("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password, new_password }),
      });
    },
    refresh: async (): Promise<AuthTokenResponse> => {
      const token = await performTokenRefresh();
      if (!token) {
        throw new ApiError(401, "Invalid or expired refresh token");
      }
      return { access_token: token, token_type: "bearer" };
    },
  },

  reports: {
    list: async (params?: {
      employee_id?: number;
      start_date?: string;
      end_date?: string;
      date_from?: string;
      date_to?: string;
      is_submitted?: boolean;
      status?: string;
      skip?: number;
      limit?: number;
      page?: number;
      page_size?: number;
    }): Promise<Report[]> => {
      const search = new URLSearchParams();
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      const from = params?.start_date || params?.date_from;
      if (from) search.set("date_from", from);
      const to = params?.end_date || params?.date_to;
      if (to) search.set("date_to", to);
      if (params?.status) {
        search.set("status", params.status);
      } else if (params?.is_submitted !== undefined) {
        search.set("status", params.is_submitted ? "submitted" : "draft");
      }
      if (params?.page) search.set("page", String(params.page));
      if (params?.page_size) search.set("page_size", String(params.page_size));
      else if (params?.limit) search.set("page_size", String(params.limit));

      const q = search.toString();
      const res = await request<unknown>(`/reports${q ? `?${q}` : ""}`);
      const rawItems: Record<string, unknown>[] = Array.isArray(res)
        ? res
        : res && typeof res === "object" && "items" in res && Array.isArray((res as { items: unknown[] }).items)
        ? ((res as { items: Record<string, unknown>[] }).items)
        : [];

      return rawItems.map((item) => normalizeReport(item));
    },
    getById: async (reportId: number): Promise<Report> => {
      const raw = await request<Record<string, unknown>>(`/reports/${reportId}`);
      return normalizeReport(raw);
    },
    getByDate: async (dateStr: string, employeeId?: number): Promise<Report> => {
      const q = employeeId ? `?employee_id=${employeeId}` : "";
      const raw = await request<Record<string, unknown>>(`/reports/by-date/${dateStr}${q}`);
      return normalizeReport(raw);
    },
    create: async (reportDate: string, employeeId?: number): Promise<Report> => {
      const raw = await request<Record<string, unknown>>("/reports", {
        method: "POST",
        body: JSON.stringify({
          report_date: reportDate,
          ...(employeeId ? { employee_id: employeeId } : {}),
        }),
      });
      return normalizeReport(raw);
    },
    submit: async (reportId: number): Promise<Report> => {
      const raw = await request<Record<string, unknown>>(`/reports/${reportId}/submit`, {
        method: "POST",
      });
      return normalizeReport(raw);
    },
    reopen: async (reportId: number): Promise<Report> => {
      const raw = await request<Record<string, unknown>>(`/reports/${reportId}/reopen`, {
        method: "POST",
      });
      return normalizeReport(raw);
    },
    getSummary: async (reportId: number): Promise<Record<string, unknown>> => {
      const raw = await request<Record<string, unknown>>(`/reports/${reportId}/summary`);
      if (!raw) return {};
      const actualColl = Number(raw.actual_collection_bdt ?? raw.total_actual_collection ?? 0);
      const commitTotal = Number(
        raw.commitments_bdt ??
          (Number(raw.total_sales_commitments || 0) + Number(raw.total_tb_commitments || 0))
      );
      const dialed = Number(raw.total_calls_dialed ?? raw.total_dialed ?? 0);
      const connected = Number(raw.total_calls_connected ?? raw.total_connected ?? 0);
      const meetTime = Number(raw.total_meeting_time_minutes ?? raw.total_meeting_duration_minutes ?? 0);
      return {
        ...raw,
        total_dialed: dialed,
        total_calls_dialed: dialed,
        total_connected: connected,
        total_calls_connected: connected,
        total_meeting_time_minutes: meetTime,
        total_meeting_duration_minutes: meetTime,
        actual_collection_bdt: actualColl,
        total_actual_collection: actualColl,
        commitments_bdt: commitTotal,
        total_sales_commitments: Number(raw.total_sales_commitments || 0),
        total_tb_commitments: Number(raw.total_tb_commitments || 0),
      };
    },
    update: async (
      reportId: number,
      data: { notes?: string | null; status?: string }
    ): Promise<Report> => {
      return request<Report>(`/reports/${reportId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
    delete: async (reportId: number): Promise<void> => {
      return request<void>(`/reports/${reportId}`, {
        method: "DELETE",
      });
    },
    getPerformanceCollectionReport: async (params?: {
      month?: string;
      employee_id?: number;
      date_from?: string;
      date_to?: string;
      lead_status?: string;
    }): Promise<PerformanceCollectionReportResponse> => {
      const search = new URLSearchParams();
      if (params?.month) search.set("month", params.month);
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      if (params?.date_from) search.set("date_from", params.date_from);
      if (params?.date_to) search.set("date_to", params.date_to);
      if (params?.lead_status) search.set("lead_status", params.lead_status);
      const q = search.toString();
      return request<PerformanceCollectionReportResponse>(
        `/reports/employee-performance-collection${q ? `?${q}` : ""}`
      );
    },
    getExecutiveCollectionReport: async (params?: {
      date?: string;
      team_id?: number;
      expect_from?: string;
      expect_to?: string;
    }): Promise<ExecutiveCollectionReportResponse> => {
      const search = new URLSearchParams();
      if (params?.date) search.set("date", params.date);
      if (params?.team_id) search.set("team_id", String(params.team_id));
      if (params?.expect_from) search.set("expect_from", params.expect_from);
      if (params?.expect_to) search.set("expect_to", params.expect_to);
      const q = search.toString();
      return request<ExecutiveCollectionReportResponse>(
        `/reports/executive-collection${q ? `?${q}` : ""}`
      );
    },
    saveMilestoneCheckpoints: async (
      data: MilestoneCheckpointsBulkSaveRequest
    ): Promise<MilestoneCheckpointRead[]> => {
      return request<MilestoneCheckpointRead[]>("/reports/milestone-checkpoints", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    getMilestoneCheckpoints: async (params: {
      month: string;
      employee_id?: number | null;
    }): Promise<MilestoneCheckpointRead[]> => {
      const search = new URLSearchParams();
      search.set("month", params.month);
      if (params.employee_id !== undefined && params.employee_id !== null) {
        search.set("employee_id", String(params.employee_id));
      }
      return request<MilestoneCheckpointRead[]>(
        `/reports/milestone-checkpoints?${search.toString()}`
      );
    },
    resetMilestoneCheckpoints: async (params: {
      month: string;
      employee_id?: number | null;
      checkpoint_day?: number;
    }): Promise<{ message: string; count: number }> => {
      const search = new URLSearchParams();
      search.set("month", params.month);
      if (params.employee_id !== undefined && params.employee_id !== null) {
        search.set("employee_id", String(params.employee_id));
      }
      if (params.checkpoint_day !== undefined && params.checkpoint_day !== null) {
        search.set("checkpoint_day", String(params.checkpoint_day));
      }
      return request<{ message: string; count: number }>(
        `/reports/milestone-checkpoints?${search.toString()}`,
        {
          method: "DELETE",
        }
      );
    },
    getCustomerDetail: async (params: {
      customer_code?: string;
      customer_phone?: string;
      customer_name?: string;
    }): Promise<CustomerDetailResponse> => {
      const search = new URLSearchParams();
      if (params.customer_code) search.set("customer_code", params.customer_code);
      if (params.customer_phone) search.set("customer_phone", params.customer_phone);
      if (params.customer_name) search.set("customer_name", params.customer_name);
      return request<CustomerDetailResponse>(`/reports/customer-detail?${search.toString()}`);
    },
  },

  calls: {
    get: async (reportId: number): Promise<CallActivityResponse> => {
      const res = await request<any>(`/reports/${reportId}/calls`);
      const rawEntries = Array.isArray(res) ? res : res?.entries || [];
      const entries: CallActivityEntry[] = rawEntries.map((item: any) => ({
        id: item.id,
        lead_category: item.lead_category,
        till_today_status: item.till_today_status ?? null,
        slot_10_to_1: item.slot_10_to_1 ?? item.slot_10am_1pm ?? null,
        slot_2_to_5: item.slot_2_to_5 ?? item.slot_2pm_5pm ?? null,
        slot_5_to_6: item.slot_5_to_6 ?? item.slot_5pm_6pm ?? null,
        total_dialed: item.total_dialed ?? null,
        total_connected: item.total_connected ?? null,
        hp_count: item.hp_count ?? item.lead_status_hp ?? null,
        p_count: item.p_count ?? item.lead_status_p ?? null,
        fub_count: item.fub_count ?? item.lead_status_fub ?? null,
        ni_count: item.ni_count ?? item.lead_status_ni ?? null,
        notes: item.notes ?? null,
      }));
      return {
        report_id: res?.report_id ?? reportId,
        report_date: res?.report_date ?? "",
        is_submitted: !!res?.is_submitted,
        entries,
        totals: res?.totals || ({} as any),
        whatsapp_package_text_count: res?.whatsapp_package_text_count ?? 0,
        carry_forward: res?.carry_forward ?? null,
      };
    },
    getCarryForward: async (reportId: number): Promise<CarryForwardInfo> => {
      return request<CarryForwardInfo>(`/reports/${reportId}/calls/carry-forward`);
    },
    upsert: async (
      reportId: number,
      entries: CallActivityEntry[],
      whatsappPackageTextCount?: number
    ): Promise<CallActivityResponse> => {
      const payload = entries.map((e: any) => ({
        lead_category: e.lead_category,
        till_today_status: e.till_today_status ?? null,
        slot_10am_1pm: e.slot_10_to_1 ?? e.slot_10am_1pm ?? null,
        slot_2pm_5pm: e.slot_2_to_5 ?? e.slot_2pm_5pm ?? null,
        slot_5pm_6pm: e.slot_5_to_6 ?? e.slot_5pm_6pm ?? null,
        total_dialed: e.total_dialed ?? null,
        total_connected: e.total_connected ?? null,
        lead_status_hp: e.hp_count ?? e.lead_status_hp ?? null,
        lead_status_p: e.p_count ?? e.lead_status_p ?? null,
        lead_status_fub: e.fub_count ?? e.lead_status_fub ?? null,
        lead_status_ni: e.ni_count ?? e.lead_status_ni ?? null,
        notes: e.notes ?? null,
      }));
      return request<CallActivityResponse>(`/reports/${reportId}/calls`, {
        method: "PUT",
        body: JSON.stringify({
          entries: payload,
          ...(whatsappPackageTextCount !== undefined
            ? { whatsapp_package_text_count: whatsappPackageTextCount }
            : {}),
        }),
      });
    },
  },

  meetings: {
    get: async (reportId: number): Promise<MeetingActivityResponse> => {
      const res = await request<any>(`/reports/${reportId}/meetings`);
      const rawEntries = Array.isArray(res) ? res : res?.entries || [];
      const entries: MeetingActivityEntry[] = rawEntries.map((item: any) => ({
        id: item.id,
        metric_type: item.metric_type ?? item.activity_type,
        till_today: item.till_today ?? item.till_today_value ?? null,
        slot_10_to_1: item.slot_10_to_1 ?? item.slot_10am_1pm ?? null,
        slot_2_to_5: item.slot_2_to_5 ?? item.slot_2pm_5pm ?? null,
        slot_5_to_6: item.slot_5_to_6 ?? item.slot_5pm_6pm ?? null,
        notes: item.notes ?? null,
      }));
      return {
        report_id: res?.report_id ?? reportId,
        report_date: res?.report_date ?? "",
        is_submitted: !!res?.is_submitted,
        entries,
        totals: res?.totals || ({} as any),
      };
    },
    upsert: async (
      reportId: number,
      entries: MeetingActivityEntry[]
    ): Promise<MeetingActivityResponse> => {
      const payload = entries.map((m: any) => ({
        activity_type: m.metric_type ?? m.activity_type,
        till_today_value: m.till_today ?? m.till_today_value ?? null,
        slot_10am_1pm: m.slot_10_to_1 ?? m.slot_10am_1pm ?? null,
        slot_2pm_5pm: m.slot_2_to_5 ?? m.slot_2pm_5pm ?? null,
        slot_5pm_6pm: m.slot_5_to_6 ?? m.slot_5pm_6pm ?? null,
        notes: m.notes ?? null,
      }));
      return request<MeetingActivityResponse>(`/reports/${reportId}/meetings`, {
        method: "PUT",
        body: JSON.stringify({ entries: payload }),
      });
    },
    getOutdoorLogs: async (dateStr: string, employeeId?: number): Promise<OutdoorVisitLog[]> => {
      const q = new URLSearchParams({ visit_date: dateStr });
      if (employeeId) q.append("employee_id", String(employeeId));
      return request<OutdoorVisitLog[]>(`/outdoor-logs?${q.toString()}`);
    },
    getActiveMeeting: async (dateStr: string, employeeId?: number): Promise<OutdoorVisitLog | null> => {
      const q = new URLSearchParams({ visit_date: dateStr });
      if (employeeId) q.append("employee_id", String(employeeId));
      return request<OutdoorVisitLog | null>(`/meetings/active?${q.toString()}`);
    },
    startMeeting: async (payload: MeetingStartPayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>("/meetings/start", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    endMeeting: async (payload: MeetingEndPayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>("/meetings/end", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    getActiveFair: async (dateStr: string, employeeId?: number): Promise<OutdoorVisitLog | null> => {
      const q = new URLSearchParams({ visit_date: dateStr });
      if (employeeId) q.append("employee_id", String(employeeId));
      return request<OutdoorVisitLog | null>(`/meetings/active?${q.toString()}`);
    },
    startFair: async (payload: FairStartPayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>("/meetings/start", {
        method: "POST",
        body: JSON.stringify({ ...payload, visit_type: "fair" }),
      });
    },
    returnFair: async (payload: FairReturnPayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>("/meetings/end", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    createOutdoorLog: async (payload: OutdoorVisitCreatePayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>("/outdoor-logs", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    updateOutdoorLog: async (logId: number, payload: OutdoorVisitUpdatePayload): Promise<OutdoorVisitLog> => {
      return request<OutdoorVisitLog>(`/outdoor-logs/${logId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    },
    report: async (params: { date_from: string; date_to: string; employee_id?: number }): Promise<MeetingReportResponse> => {
      const q = new URLSearchParams({ date_from: params.date_from, date_to: params.date_to });
      if (params.employee_id) q.set("employee_id", String(params.employee_id));
      return request<MeetingReportResponse>(`/meetings/report?${q.toString()}`);
    },
    customers: async (params: {
      onboarded: boolean;
      source?: string;
      status?: string;
      search?: string;
      employeeId?: number;
    }): Promise<MeetingCustomersResponse> => {
      const q = new URLSearchParams({ onboarded: String(params.onboarded) });
      if (params.source && params.source !== "all") q.set("source", params.source);
      if (params.status && params.status !== "all") q.set("status", params.status);
      if (params.search?.trim()) q.set("search", params.search.trim());
      if (params.employeeId) q.set("employee_id", String(params.employeeId));
      return request<MeetingCustomersResponse>(`/meetings/customers?${q.toString()}`);
    },
    deleteOutdoorLog: async (logId: number): Promise<{ success: boolean }> => {
      return request<{ success: boolean }>(`/outdoor-logs/${logId}`, {
        method: "DELETE",
      });
    },
  },

  sales: {
    get: async (reportId: number): Promise<SalesCollectionResponse> => {
      const res = await request<SalesCollectionResponse>(`/reports/${reportId}/sales-collections`);
      return { ...res, entries: (res.entries || []).map(withAmount) };
    },
    create: async (
      reportId: number,
      entry: Omit<SalesCollectionEntry, "id" | "report_id">
    ): Promise<SalesCollectionEntry> => {
      return withAmount(
        await request<SalesCollectionEntry>(`/reports/${reportId}/sales-collections`, {
          method: "POST",
          body: JSON.stringify(entry),
        })
      );
    },
    update: async (
      reportId: number,
      entryId: number,
      entry: Partial<SalesCollectionEntry> & { reschedule_reason?: string }
    ): Promise<SalesCollectionEntry> => {
      return withAmount(
        await request<SalesCollectionEntry>(`/reports/${reportId}/sales-collections/${entryId}`, {
          method: "PUT",
          body: JSON.stringify(entry),
        })
      );
    },
    /** One customer's sales / collection on one day, saved into that day's report */
    quick: async (body: QuickEntryPayload): Promise<QuickEntryResult> => {
      const res = await request<QuickEntryResult>("/sales-collections/quick", { method: "POST", body: JSON.stringify(body) });
      return { ...res, entries: res.entries.map(withAmount) };
    },
    /** A customer's latest payments and commitments */
    leadPayments: async (leadId: number): Promise<{ lead_id: number; entries: LeadPaymentItem[] }> => {
      const res = await request<{ lead_id: number; entries: LeadPaymentItem[] }>(`/sales-collections/lead/${leadId}`);
      return { ...res, entries: res.entries.map(withAmount) };
    },
    delete: async (reportId: number, entryId: number): Promise<void> => {
      return request<void>(`/reports/${reportId}/sales-collections/${entryId}`, {
        method: "DELETE",
      });
    },
    getCommitmentsPipeline: async (params?: {
      employee_id?: number;
      date_from?: string;
      date_to?: string;
    }): Promise<CommitmentPipelineResponse> => {
      const search = new URLSearchParams();
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      if (params?.date_from) search.set("date_from", params.date_from);
      if (params?.date_to) search.set("date_to", params.date_to);
      const q = search.toString();
      const res = await request<CommitmentPipelineResponse>(`/sales-collections/commitments/pipeline${q ? `?${q}` : ""}`);
      return { ...res, total_promised_amount: Number(res.total_promised_amount) || 0, items: (res.items || []).map(withAmount) };
    },
  },

  dashboard: {
    getSummary: async (params?: {
      start_date?: string;
      end_date?: string;
      employee_id?: number;
    }): Promise<DashboardSummary> => {
      const search = new URLSearchParams();
      if (params?.start_date) {
        search.set("start_date", params.start_date);
        search.set("date_from", params.start_date);
      }
      if (params?.end_date) {
        search.set("end_date", params.end_date);
        search.set("date_to", params.end_date);
      }
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));

      const q = search.toString();
      const raw = await request<any>(`/dashboard/summary${q ? `?${q}` : ""}`);
      return {
        period_start: raw.period_start || raw.date_from || "",
        period_end: raw.period_end || raw.date_to || "",
        total_reports: raw.total_reports ?? raw.report_count ?? 0,
        submitted_reports: raw.submitted_reports ?? 0,
        total_calls_dialed: raw.total_calls_dialed ?? raw.total_dialed ?? 0,
        total_calls_connected: raw.total_calls_connected ?? raw.total_connected ?? 0,
        connection_rate_pct: raw.connection_rate_pct !== undefined && raw.connection_rate_pct !== null ? Number(raw.connection_rate_pct) : null,
        total_call_duration_minutes: raw.total_call_duration_minutes ?? 0,
        total_meeting_time_minutes: raw.total_meeting_time_minutes ?? raw.total_meeting_duration_minutes ?? 0,
        total_outdoor_visits: raw.total_outdoor_visits ?? 0,
        total_indoor_cx: raw.total_indoor_cx ?? 0,
        actual_collection_bdt: Number(raw.actual_collection_bdt ?? raw.total_actual_collection ?? 0),
        commitments_bdt: Number(raw.commitments_bdt ?? (Number(raw.total_sales_commitments || 0) + Number(raw.total_tb_commitments || 0))),
        tb_collection_bdt: Number(raw.tb_collection_bdt ?? raw.total_tb_collection ?? 0),
        tb_commitments_bdt: Number(raw.tb_commitments_bdt ?? raw.total_tb_commitments ?? 0),
        emi_collection_bdt: Number(raw.emi_collection_bdt ?? raw.total_emi_collection ?? 0),
        by_category: raw.by_category || {},
        by_slot: raw.by_slot || {},
      };
    },
    getEmployeeSummary: async (
      employeeId: number,
      params?: { start_date?: string; end_date?: string }
    ): Promise<DashboardSummary> => {
      const search = new URLSearchParams();
      if (params?.start_date) {
        search.set("start_date", params.start_date);
        search.set("date_from", params.start_date);
      }
      if (params?.end_date) {
        search.set("end_date", params.end_date);
        search.set("date_to", params.end_date);
      }
      const q = search.toString();
      return request<DashboardSummary>(
        `/dashboard/employee/${employeeId}${q ? `?${q}` : ""}`
      );
    },
    getLeaderboard: async (params?: {
      start_date?: string;
      end_date?: string;
      employee_id?: number;
    }): Promise<PerformanceLeaderboardResponse> => {
      const search = new URLSearchParams();
      if (params?.start_date) {
        search.set("start_date", params.start_date);
        search.set("date_from", params.start_date);
      }
      if (params?.end_date) {
        search.set("end_date", params.end_date);
        search.set("date_to", params.end_date);
      }
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      const q = search.toString();
      return request<PerformanceLeaderboardResponse>(
        `/dashboard/performance-leaderboard${q ? `?${q}` : ""}`
      );
    },
    getFinancialTrend: async (params?: {
      start_date?: string;
      end_date?: string;
      employee_id?: number;
    }): Promise<FinancialTrendResponse> => {
      const search = new URLSearchParams();
      if (params?.start_date) {
        search.set("start_date", params.start_date);
        search.set("date_from", params.start_date);
      }
      if (params?.end_date) {
        search.set("end_date", params.end_date);
        search.set("date_to", params.end_date);
      }
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      const q = search.toString();
      return request<FinancialTrendResponse>(
        `/dashboard/financial-trend${q ? `?${q}` : ""}`
      );
    },
  },

  employees: {
    list: async (params?: {
      skip?: number;
      limit?: number;
      role?: string;
      is_active?: boolean;
      search?: string;
    }): Promise<User[]> => {
      const search = new URLSearchParams();
      if (params?.skip !== undefined) search.set("skip", String(params.skip));
      if (params?.limit !== undefined) search.set("limit", String(params.limit));
      if (params?.role) search.set("role", params.role);
      if (params?.is_active !== undefined) search.set("is_active", String(params.is_active));
      if (params?.search) search.set("search", params.search);

      const q = search.toString();
      return request<User[]>(`/employees${q ? `?${q}` : ""}`);
    },
    get: async (userId: number): Promise<User> => {
      return request<User>(`/employees/${userId}`);
    },
    create: async (data: {
      id?: number;
      full_name: string;
      email: string;
      phone?: string | null;
      designation?: string | null;
      username: string;
      password: string;
      role: UserRole;
      team_id?: number | null;
      reporting_manager_id?: number | null;
      client_count?: number;
      client_share_count?: number;
      joining_date?: string | null;
    }): Promise<User> => {
      return request<User>("/employees", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    update: async (
      userId: number,
      data: Partial<{
        id?: number;
        full_name: string;
        email: string;
        phone?: string | null;
        designation?: string | null;
        role: UserRole;
        is_active: boolean;
        password?: string;
        team_id?: number | null;
        reporting_manager_id?: number | null;
        client_count?: number;
        client_share_count?: number;
        joining_date?: string | null;
      }>
    ): Promise<User> => {
      return request<User>(`/employees/${userId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
    delete: async (userId: number): Promise<void> => {
      return request<void>(`/employees/${userId}`, {
        method: "DELETE",
      });
    },
    bulkUpload: async (formData: FormData): Promise<BulkUploadEmployeesResponse> => {
      return request<BulkUploadEmployeesResponse>("/employees/bulk-upload", {
        method: "POST",
        body: formData,
      });
    },
  },

  teams: {
    list: async (includeInactive = false): Promise<Team[]> => {
      const q = includeInactive ? "?include_inactive=true" : "";
      return request<Team[]>(`/teams${q}`);
    },
    create: async (data: {
      name: string;
      director_name?: string | null;
      display_order?: number;
      is_active?: boolean;
    }): Promise<Team> => {
      return request<Team>("/teams", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    update: async (
      teamId: number,
      data: Partial<{
        name: string;
        director_name?: string | null;
        display_order?: number;
        is_active?: boolean;
      }>
    ): Promise<Team> => {
      return request<Team>(`/teams/${teamId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
    delete: async (teamId: number): Promise<void> => {
      return request<void>(`/teams/${teamId}`, {
        method: "DELETE",
      });
    },
    bulkAssign: async (
      teamId: number,
      employeeIds: number[],
      role?: string,
      reportingManagerId?: number | null
    ): Promise<{ message: string }> => {
      const payload: Record<string, any> = { team_id: teamId, employee_ids: employeeIds };
      if (role) payload.role = role;
      if (reportingManagerId !== undefined) payload.reporting_manager_id = reportingManagerId;
      return request<{ message: string }>(`/teams/${teamId}/assign`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    /** The group & team hierarchy as CSV (one row per staff member) */
    exportHierarchy: async (): Promise<{ filename: string; csv: string }> => request("/teams/hierarchy/export"),
    /** Check a hierarchy CSV (apply=false) or save it (apply=true; only with no errors) */
    importHierarchy: async (csv: string, apply: boolean): Promise<HierarchyImportResult> =>
      request("/teams/hierarchy/import", { method: "POST", body: JSON.stringify({ csv, apply }) }),
  },

  settings: {
    getTargets: async (params?: {
      target_date?: string;
      employee_id?: number;
    }): Promise<DailyTarget[]> => {
      const search = new URLSearchParams();
      if (params?.target_date) search.set("target_date", params.target_date);
      if (params?.employee_id) search.set("employee_id", String(params.employee_id));
      const q = search.toString();
      const res = await request<unknown>(`/targets${q ? `?${q}` : ""}`);
      return Array.isArray(res) ? (res as DailyTarget[]) : [];
    },
    createTarget: async (data: Partial<DailyTarget>): Promise<DailyTarget> => {
      return request<DailyTarget>("/targets", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    /**
     * Same target for picked employees (employee_ids null = all employees / the default).
     * A same-date target is updated, not duplicated. With kind, only call or only sales numbers are saved.
     */
    createTargetsBulk: async (
      data: Partial<DailyTarget> & { employee_ids: number[] | null; kind?: "call" | "sales" }
    ): Promise<DailyTarget[]> =>
      request<DailyTarget[]>("/targets/bulk", { method: "POST", body: JSON.stringify(data) }),
    /** With kind, only that kind's numbers change (the other kind on the same row is kept) */
    updateTarget: async (
      targetId: number,
      data: Partial<DailyTarget>,
      kind?: "call" | "sales"
    ): Promise<DailyTarget> => {
      return request<DailyTarget>(`/targets/${targetId}${kind ? `?kind=${kind}` : ""}`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
    /** With kind, only that kind's numbers are removed */
    deleteTarget: async (targetId: number, kind?: "call" | "sales"): Promise<void> => {
      return request<void>(`/targets/${targetId}${kind ? `?kind=${kind}` : ""}`, {
        method: "DELETE",
      });
    },
    getSystemSettings: async (namespace?: string): Promise<SystemSetting[]> => {
      const q = namespace ? `?namespace=${encodeURIComponent(namespace)}` : "";
      return request<SystemSetting[]>(`/settings/system${q}`);
    },
    updateSystemSetting: async (data: {
      namespace: string;
      key: string;
      value: string;
      description?: string;
    }): Promise<SystemSetting> => {
      return request<SystemSetting>("/settings/system", {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
  },
  reminders: {
    get: async (employeeId?: number): Promise<RemindersResponse> => {
      const q = employeeId ? `?employee_id=${employeeId}` : "";
      return request<RemindersResponse>(`/reminders${q}`);
    },
  },
  notices: {
    list: async (params?: { status?: string; notice_type?: string }): Promise<Notice[]> => {
      const search = new URLSearchParams();
      if (params?.status) search.set("status", params.status);
      if (params?.notice_type) search.set("notice_type", params.notice_type);
      const q = search.toString();
      return request<Notice[]>(`/notices${q ? `?${q}` : ""}`);
    },
    get: async (noticeId: number): Promise<Notice> => {
      return request<Notice>(`/notices/${noticeId}`);
    },
    createText: async (data: {
      title: string;
      content: string;
      priority?: string;
    }): Promise<Notice> => {
      return request<Notice>("/notices/text", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    createPdf: async (formData: FormData): Promise<Notice> => {
      return request<Notice>("/notices/pdf", {
        method: "POST",
        body: formData,
      });
    },
    review: async (
      noticeId: number,
      data: { status: "published" | "rejected"; approval_note?: string }
    ): Promise<Notice> => {
      return request<Notice>(`/notices/${noticeId}/review`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    delete: async (noticeId: number): Promise<void> => {
      return request<void>(`/notices/${noticeId}`, {
        method: "DELETE",
      });
    },
  },

  crm: {
    getStatus: async (): Promise<{
      configured: boolean;
      base_url: string;
      leads_url: string;
      username_configured: boolean;
      auth_token_configured: boolean;
    }> => {
      return request("/crm/status");
    },
    getLeads: async (params?: {
      force_refresh?: boolean;
      query?: string;
      status?: string;
      from_date?: string;
      to_date?: string;
      active_status?: string;
      order_dir?: string;
      page?: number;
      per_page?: number;
    }): Promise<{
      success: boolean;
      error?: string;
      leads: Array<{
        id: string | number;
        lead_code?: string;
        name: string;
        phone: string;
        email: string;
        project: string;
        status: string;
        source: string;
        assigned_to: string;
        created_at: string;
        address?: string;
        organization?: string;
        profession?: string;
        notes?: string;
        badge?: string;
        crm_link?: string;
        last_activity?: string;
        next_activity?: string;
        raw?: any;
      }>;
      total: number;
      raw_total?: number;
      records_total?: number;
      records_filtered?: number;
      page?: number;
      per_page?: number;
      total_pages?: number;
      from_cache?: boolean;
      fetched_at?: string;
    }> => {
      const q = new URLSearchParams();
      if (params?.force_refresh) q.set("force_refresh", "true");
      if (params?.query) q.set("query", params.query);
      if (params?.status) q.set("status", params.status);
      if (params?.from_date) q.set("from_date", params.from_date);
      if (params?.to_date) q.set("to_date", params.to_date);
      if (params?.active_status) q.set("active_status", params.active_status);
      if (params?.order_dir) q.set("order_dir", params.order_dir);
      if (params?.page) q.set("page", params.page.toString());
      if (params?.per_page) q.set("per_page", params.per_page.toString());
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/crm/leads${queryStr}`);
    },
    getPipelineSummary: async (params?: {
      force_refresh?: boolean;
      limit?: number;
      time_range?: string;
      from_date?: string;
      to_date?: string;
    }): Promise<CrmPipelineSummaryResponse> => {
      const q = new URLSearchParams();
      if (params?.force_refresh) q.set("force_refresh", "true");
      if (params?.limit) q.set("limit", params.limit.toString());
      if (params?.time_range) q.set("time_range", params.time_range);
      if (params?.from_date) q.set("from_date", params.from_date);
      if (params?.to_date) q.set("to_date", params.to_date);
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/crm/pipeline-summary${queryStr}`);
    },
    getExecutiveLeads: async (executiveName: string, params?: {
      time_range?: string;
      status?: string;
      query?: string;
    }): Promise<{
      success: boolean;
      executive: string;
      total: number;
      total_executive_leads: number;
      hp_count: number;
      p_count: number;
      fup_count: number;
      leads: any[];
      time_range: string;
    }> => {
      const q = new URLSearchParams();
      if (params?.time_range) q.set("time_range", params.time_range);
      if (params?.status) q.set("status", params.status);
      if (params?.query) q.set("query", params.query);
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/crm/executives/${encodeURIComponent(executiveName)}/leads${queryStr}`);
    },
    startFullSync: async (batchSize = 1000): Promise<{ started: boolean; message: string; status: any }> => {
      return request(`/crm/full-sync/start?batch_size=${batchSize}`, { method: "POST" });
    },
    getFullSyncStatus: async (): Promise<{
      running: boolean;
      current: number;
      total: number;
      percent: number;
      status: string;
      started_at?: string;
      completed_at?: string;
      last_synced_at?: string;
      error?: string;
      has_cache?: boolean;
      cached_total?: number;
      is_full_sync?: boolean;
    }> => {
      return request("/crm/full-sync/status");
    },
    cancelFullSync: async (): Promise<{ cancelled: boolean; message: string }> => {
      return request("/crm/full-sync/cancel", { method: "POST" });
    },
    getDebug: async (): Promise<{
      configured: boolean;
      base_url: string;
      login_url: string;
      leads_url: string;
      username?: string;
      has_password?: boolean;
      has_auth_token?: boolean;
      steps: Array<{
        step: string;
        url?: string;
        status_code?: number;
        final_url?: string;
        cookies_set?: string[];
        is_html?: boolean;
        result?: any;
        content_type?: string;
        snippet?: string;
        error?: string;
      }>;
    }> => {
      return request("/crm/debug");
    },
    getPhoneIndexStatus: async (): Promise<{
      total_indexed: number;
      is_syncing: boolean;
      running: boolean;
      progress?: number;
      percent?: number;
      current?: number;
      total?: number;
      last_synced?: string;
      status?: string;
    }> => {
      return request("/crm/phone-index-status");
    },
    syncPhoneIndex: async (batchSize = 2500): Promise<{ started: boolean; message: string; status?: any }> => {
      return request(`/crm/sync-phone-index?batch_size=${batchSize}`, { method: "POST" });
    },
    cancelPhoneIndexSync: async (): Promise<{ cancelled: boolean; message: string }> => {
      return request("/crm/cancel-phone-index-sync", { method: "POST" });
    },
    deduplicatePhones: async (phones: string[]): Promise<{
      total_input: number;
      unique_input_phones: number;
      clean_count: number;
      duplicates_count: number;
      clean_numbers: string[];
      duplicates: Array<{
        input_phone: string;
        phone_normalized: string;
        matched_phone: string;
        lead_name: string;
        assigned_to: string;
        status: string;
        project: string;
        source: string;
        created_at: string;
      }>;
      index_total?: number;
      is_syncing?: boolean;
      used_live_search?: boolean;
      time_taken_seconds?: number;
    }> => {
      return request("/crm/deduplicate", {
        method: "POST",
        body: JSON.stringify({ phones }),
      });
    },
  },

  leadWorkflow: {
    getSummary: async (employeeId?: number): Promise<LeadSummaryResponse> => {
      const q = employeeId ? `?employee_id=${employeeId}` : "";
      return request(`/leads-workflow/summary${q}`);
    },
    getLeads: async (params?: {
      source?: string;
      status?: string;
      search?: string;
      employee_id?: number;
      delegation?: string;
      limit?: number;
      offset?: number;
    }): Promise<{
      items: WorkflowLead[];
      total: number;
      limit: number;
      offset: number;
    }> => {
      const q = new URLSearchParams();
      if (params?.source && params.source !== "all") q.set("source", params.source);
      if (params?.status && params.status !== "all") q.set("status", params.status);
      if (params?.search) q.set("search", params.search);
      if (params?.employee_id) q.set("employee_id", params.employee_id.toString());
      if (params?.delegation) q.set("delegation", params.delegation);
      if (params?.limit) q.set("limit", params.limit.toString());
      if (params?.offset) q.set("offset", params.offset.toString());
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/leads-workflow${queryStr}`);
    },
    createLead: async (payload: CreateLeadPayload): Promise<WorkflowLead> => {
      return request("/leads-workflow", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    recordCallOutcome: async (
      leadId: number,
      payload: LeadCallOutcomePayload
    ): Promise<WorkflowLead> => {
      return request(`/leads-workflow/${leadId}/call-outcome`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    deleteLead: async (leadId: number): Promise<{ success: boolean; message: string }> => {
      return request(`/leads-workflow/${leadId}`, {
        method: "DELETE",
      });
    },
    getCallLogs: async (leadId: number): Promise<LeadCallLog[]> => {
      return request(`/leads-workflow/${leadId}/call-logs`);
    },
    delegateLead: async (leadId: number, payload: LeadDelegatePayload): Promise<WorkflowLead> => {
      return request(`/leads-workflow/${leadId}/delegate`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    revokeDelegation: async (leadId: number): Promise<WorkflowLead> => {
      return request(`/leads-workflow/${leadId}/revoke-delegation`, {
        method: "POST",
      });
    },
    bulkDelegate: async (
      payload: BulkLeadDelegatePayload
    ): Promise<{ success: boolean; delegated_count: number; delegated_to_name: string }> => {
      return request("/leads-workflow/bulk-delegate", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    bulkRevokeDelegation: async (
      payload: BulkRevokeDelegatePayload
    ): Promise<{ success: boolean; revoked_count: number }> => {
      return request("/leads-workflow/bulk-revoke-delegation", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    getShareableColleagues: async (leadId?: number): Promise<User[]> => {
      const q = leadId ? `?lead_id=${leadId}` : "";
      return request(`/leads-workflow/shareable-colleagues${q}`);
    },
    getTransferPreview: async (fromEmployeeId: number): Promise<LeadTransferPreview> => {
      return request(`/leads-workflow/transfer-preview?from_employee_id=${fromEmployeeId}`);
    },
    transferLeads: async (payload: LeadTransferPayload): Promise<LeadTransferResponse> => {
      return request("/leads-workflow/transfer", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    getTransferHistory: async (params?: {
      from_employee_id?: number;
      to_employee_id?: number;
      lead_id?: number;
      limit?: number;
      offset?: number;
    }): Promise<LeadTransferLog[]> => {
      const q = new URLSearchParams();
      if (params?.from_employee_id) q.set("from_employee_id", params.from_employee_id.toString());
      if (params?.to_employee_id) q.set("to_employee_id", params.to_employee_id.toString());
      if (params?.lead_id) q.set("lead_id", params.lead_id.toString());
      if (params?.limit) q.set("limit", params.limit.toString());
      if (params?.offset) q.set("offset", params.offset.toString());
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/leads-workflow/transfer-history${queryStr}`);
    },
    getPipelineSummary: async (): Promise<LeadPipelineSummaryResponse> => {
      return request("/leads-workflow/pipeline-summary");
    },
    onboardLead: async (leadId: number): Promise<LeadOnboardResponse> => {
      return request(`/leads-workflow/${leadId}/onboard`, {
        method: "POST",
      });
    },
    /** Booking done: ask the CR portal for the customer's deed (once; a failed send can be sent again) */
    requestDeed: async (leadId: number, note?: string): Promise<LeadOnboardResponse> =>
      request(`/leads-workflow/${leadId}/deed-request`, { method: "POST", body: JSON.stringify({ note: note || null }) }),
    resendOnboardLead: async (leadId: number): Promise<LeadOnboardResponse> => {
      return request(`/leads-workflow/${leadId}/resend-onboard`, {
        method: "POST",
      });
    },
    resendAllFailedOnboard: async (): Promise<{
      success: boolean;
      total: number;
      succeeded: number;
      failed: number;
      message: string;
    }> => {
      return request("/leads-workflow/onboarded/resend-all", {
        method: "POST",
      });
    },
    getOnboardedLeads: async (params?: {
      employee_id?: number;
      search?: string;
      date_from?: string;
      date_to?: string;
      limit?: number;
      offset?: number;
    }): Promise<OnboardedLeadsListResponse> => {
      const q = new URLSearchParams();
      if (params?.employee_id) q.set("employee_id", params.employee_id.toString());
      if (params?.search) q.set("search", params.search);
      if (params?.date_from) q.set("date_from", params.date_from);
      if (params?.date_to) q.set("date_to", params.date_to);
      if (params?.limit) q.set("limit", params.limit.toString());
      if (params?.offset) q.set("offset", params.offset.toString());
      const queryStr = q.toString() ? `?${q.toString()}` : "";
      return request(`/leads-workflow/onboarded${queryStr}`);
    },
  },
  get leads() {
    return this.leadWorkflow;
  },

  // ─── Monthly Tracker (per-employee scorecard) ───────────────────────────────
  // ─── Call Logs (admin: every call with recorded duration) ───────────────────
  callLogs: {
    list: async (
      params: { date_from: string; date_to: string; employee_id?: number } & CallLogFilters
    ): Promise<CallLogListResponse> => {
      const q = new URLSearchParams({ date_from: params.date_from, date_to: params.date_to });
      if (params.employee_id) q.set("employee_id", String(params.employee_id));
      if (params.status) q.set("status", params.status);
      if (params.connected) q.set("connected", params.connected);
      if (params.hours && params.hours !== "all") q.set("hours", params.hours);
      if (params.min_sec != null) q.set("min_sec", String(params.min_sec));
      if (params.max_sec != null) q.set("max_sec", String(params.max_sec));
      return request<CallLogListResponse>(`/call-logs?${q.toString()}`);
    },
  },

  appActivity: {
    /** hours "office" = only calls that started 10 AM - 7 PM (Dhaka time) */
    report: async (params: { date_from: string; date_to: string; hours?: "all" | "office" }): Promise<AppReportResponse> => {
      const q = new URLSearchParams(params);
      return request<AppReportResponse>(`/app-activity/report?${q.toString()}`);
    },
    calls: async (params: { sim_number: string; date_from: string; date_to: string; hours?: "all" | "office" }): Promise<{ items: AppCallItem[]; truncated: boolean }> => {
      const q = new URLSearchParams(params);
      return request(`/app-activity/calls?${q.toString()}`);
    },
    usage: async (params: { sim_number: string; date_from: string; date_to: string }): Promise<{ items: AppUsageItem[] }> => {
      const q = new URLSearchParams(params);
      return request(`/app-activity/usage?${q.toString()}`);
    },
    /** Admin only: take the phone off the report (app uninstalled); old calls stay, the next sync brings it back */
    removeDevice: async (simNumber: string): Promise<{ devices: number }> => {
      const q = new URLSearchParams({ sim_number: simNumber });
      return request(`/app-activity/device?${q.toString()}`, { method: "DELETE" });
    },
    /** Admin only: delete every call, usage row and device of one SIM number */
    deleteData: async (simNumber: string): Promise<{ calls: number; usage_rows: number; devices: number }> => {
      const q = new URLSearchParams({ sim_number: simNumber });
      return request(`/app-activity/data?${q.toString()}`, { method: "DELETE" });
    },
  },

  monthlyTracker: {
    get: async (
      month: string,
      employeeId?: number,
      period?: { date_from?: string; date_to?: string }
    ): Promise<MonthlyTrackerResponse> => {
      const q = new URLSearchParams({ month });
      if (employeeId) q.set("employee_id", String(employeeId));
      if (period?.date_from) q.set("date_from", period.date_from);
      if (period?.date_to) q.set("date_to", period.date_to);
      return request<MonthlyTrackerResponse>(`/monthly-tracker?${q.toString()}`);
    },
    getInputs: async (month: string, employeeId: number): Promise<TrackerInputsResponse> => {
      const q = new URLSearchParams({ month, employee_id: String(employeeId) });
      return request<TrackerInputsResponse>(`/monthly-tracker/inputs?${q.toString()}`);
    },
    saveInputs: async (payload: TrackerInputsSave): Promise<TrackerInputsResponse> => {
      return request<TrackerInputsResponse>(`/monthly-tracker/inputs`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    },
    saveTwd: async (
      month: string,
      twd: number | null
    ): Promise<{ month: string; twd: number; twd_is_default: boolean }> => {
      return request(`/monthly-tracker/twd`, {
        method: "PUT",
        body: JSON.stringify({ month, twd }),
      });
    },
  },

  /** Sunset CRM New Assignment sync (admin / sub admin) */
  crmAssignments: {
    status: async (): Promise<CrmSyncStatus> => request<CrmSyncStatus>("/crm-assignments/status"),
    syncNow: async (): Promise<CrmSyncResult> =>
      request<CrmSyncResult>("/crm-assignments/sync", { method: "POST" }),
    /** Anyone: Call page "Check new leads" (the server reads the CRM at most once a minute) */
    refresh: async (): Promise<{ ok: boolean; skipped: boolean; error: string | null }> =>
      request("/crm-assignments/refresh", { method: "POST" }),
    /** Full admin: checks the token with the CRM, saves it, then syncs once */
    saveToken: async (token: string): Promise<CrmSyncResult> =>
      request<CrmSyncResult>("/crm-assignments/token", { method: "PUT", body: JSON.stringify({ token }) }),
    removeToken: async (): Promise<void> => {
      await request("/crm-assignments/token", { method: "DELETE" });
    },
  },

  /** Settings: Lead Exchange (New Assignment not dialed in 14 h) and Junk leads. Admin and sub admin. */
  leadExchange: {
    summary: async (days = 7): Promise<LeadExchangeSummary> =>
      request<LeadExchangeSummary>(`/lead-exchange/summary?days=${days}`),
    run: async (): Promise<LeadExchangeRun> => request<LeadExchangeRun>("/lead-exchange/run", { method: "POST" }),
    /** Junk page: junk leads waiting to be given, and the latest given */
    junk: async (limit = 200): Promise<JunkLeadsResponse> => request<JunkLeadsResponse>(`/lead-exchange/junk?limit=${limit}`),
    /** Share junk leads among picked employees (count = how many in total; default all) */
    assignJunk: async (employee_ids: number[], count?: number): Promise<{ given: number; by_employee: Record<string, number> }> =>
      request("/lead-exchange/junk/assign", { method: "POST", body: JSON.stringify({ employee_ids, count }) }),
  },

  /** Settings: API key the Sunset CRM uses to read meetings (GET /integrations/meetings) */
  meetingFeed: {
    status: async (): Promise<MeetingFeedStatus> => request<MeetingFeedStatus>("/integrations/meeting-feed"),
    /** Full admin. New key, shown only in this answer; the old key stops working */
    newKey: async (): Promise<MeetingFeedStatus & { key: string }> =>
      request("/integrations/meeting-feed/key", { method: "POST" }),
    removeKey: async (): Promise<void> => {
      await request("/integrations/meeting-feed/key", { method: "DELETE" });
    },
  },

  fairs: {
    /** current = active fairs that have not ended (the executive's picker) */
    list: async (current = false): Promise<Fair[]> => request<Fair[]>(`/fairs${current ? "?current=true" : ""}`),
    report: async (): Promise<FairReport> => request<FairReport>("/fairs/report"),
    create: async (payload: FairPayload): Promise<Fair> =>
      request<Fair>("/fairs", { method: "POST", body: JSON.stringify(payload) }),
    update: async (id: number, payload: Partial<FairPayload>): Promise<Fair> =>
      request<Fair>(`/fairs/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    remove: async (id: number): Promise<void> => request<void>(`/fairs/${id}`, { method: "DELETE" }),
    checkNumbers: async (phones: string[], employeeId?: number): Promise<PhoneCheckResult> =>
      request<PhoneCheckResult>("/fairs/leads/check", {
        method: "POST",
        body: JSON.stringify({ phones, employee_id: employeeId ?? null }),
      }),
    addLeads: async (phones: string[], fairId: number | null, employeeId?: number, names?: string[]): Promise<FairLeadsCreated> =>
      request<FairLeadsCreated>("/fairs/leads", {
        method: "POST",
        body: JSON.stringify({ phones, names: names ?? null, fair_id: fairId, employee_id: employeeId ?? null }),
      }),
    myLeads: async (which: "recent" | "no_name" | "no_fair", employeeId?: number): Promise<FairLeadsList> => {
      const q = new URLSearchParams({ which });
      if (employeeId) q.set("employee_id", String(employeeId));
      return request<FairLeadsList>(`/fairs/leads?${q.toString()}`);
    },
    saveDetails: async (items: FairLeadDetail[]): Promise<{ updated: number }> =>
      request<{ updated: number }>("/fairs/leads/details", { method: "PUT", body: JSON.stringify({ items }) }),
    assignFair: async (leadIds: number[], fairId: number): Promise<{ updated: number }> =>
      request<{ updated: number }>("/fairs/leads/fair", {
        method: "PUT",
        body: JSON.stringify({ lead_ids: leadIds, fair_id: fairId }),
      }),
  },
};

export { ApiError };
