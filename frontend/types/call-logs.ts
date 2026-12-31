/** Admin Call Logs — mirrors backend app/schemas/call_log_report.py */
export interface CallLogItem {
  id: number;
  called_at: string;
  caller_id: number;
  caller_name: string;
  lead_id: number;
  lead_name: string;
  lead_phone: string;
  from_status?: string | null;
  to_status: string;
  call_duration_seconds?: number | null;
  notes?: string | null;
}

/** One caller's calls in the period (every matching call, not only the listed 2,000) */
export interface CallLogEmployeeSummary {
  employee_id: number;
  employee_name: string;
  dials: number;
  connected: number;
  nr: number;
  hp: number;
  p: number;
  fup: number;
  ni: number;
  talk_seconds: number;
}

export interface CallLogFilters {
  status?: "hp" | "p" | "fup" | "ni" | "nr";
  connected?: "yes" | "no";
  hours?: "all" | "office";
  min_sec?: number;
  max_sec?: number;
}

export interface CallLogListResponse {
  date_from: string;
  date_to: string;
  summary: { calls: number; total_seconds: number; avg_seconds: number; connected?: number; nr?: number };
  by_employee?: CallLogEmployeeSummary[];
  items: CallLogItem[];
  truncated: boolean;
}
