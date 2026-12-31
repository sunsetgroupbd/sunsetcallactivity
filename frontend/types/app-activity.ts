/** Sunset Android app: App Call Report (GET /app-activity/*) */

export interface AppCallTotals {
  outgoing: number;
  connected: number;
  incoming: number;
  missed: number;
  rejected: number;
  talk_sec: number;
}

export interface AppUsageTotals {
  total_sec: number;
  by_group: Record<string, number>;
  /** null = the phone sent only daily totals, so office/outside can't be split */
  office_sec: number | null;
  outside_sec: number | null;
}

export interface AppDeviceStatus {
  device_id: string;
  device_model?: string | null;
  app_version?: string | null;
  perm_call_log?: boolean | null;
  perm_usage_access?: boolean | null;
  last_seen_at?: string | null;
  last_call_sync_at?: string | null;
  last_usage_sync_at?: string | null;
}

export interface AppEmployeeRow {
  employee_id: number | null;
  employee_name: string;
  sim_number: string;
  calls: AppCallTotals;
  usage: AppUsageTotals;
  devices: AppDeviceStatus[];
  last_seen_at?: string | null;
}

export interface AppReportResponse {
  date_from: string;
  date_to: string;
  groups: string[];
  rows: AppEmployeeRow[];
  unmatched: AppEmployeeRow[];
  no_app: string[];
  /** calls counted only inside office hours */
  office_only?: boolean;
  office_hours: string;
}

export interface AppCallItem {
  started_at: string;
  phone_number: string;
  call_type: "outgoing" | "incoming" | "missed" | "rejected";
  duration_sec: number;
  sim_number: string;
}

export interface AppUsageItem {
  package: string;
  app_name: string;
  group: string;
  total_sec: number;
  office_sec: number | null;
  outside_sec: number | null;
  last_used_at?: string | null;
}
