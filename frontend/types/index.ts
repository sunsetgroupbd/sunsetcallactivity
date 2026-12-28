/**
 * TypeScript definitions for Sunset Group Daily Call Activity Dashboard
 * Aligned with FastAPI backend schemas.
 */

export type UserRole = "admin" | "sub_admin" | "tl" | "co" | "employee";

export interface User {
  id: number;
  email: string;
  phone?: string | null;
  designation?: string | null;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  team_id?: number | null;
  team_name?: string | null;
  reporting_manager_id?: number | null;
  reporting_manager_name?: string | null;
  client_count?: number;
  client_share_count?: number;
  /** Optional, for sales staff: new joiners get junk leads */
  joining_date?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Team {
  id: number;
  name: string;
  director_name?: string | null;
  display_order: number;
  is_active: boolean;
  member_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface ExecutiveCollectionRow {
  sl_no?: number | null;
  employee_id?: number | null;
  name: string;
  position: string;
  is_manager: boolean;
  client: number;
  share: number;
  new_mgt_given_target: number;
  mgt_given_target: number;
  achieved: number;
  achievement_pct: number;
  dues: number;
  token: number;
  sold_share: number;
  new_sales: number;
  emi: number;
  other_collection: number;
  total_collection: number;
  expected: number;
  expected_achieved: number;
  expected_dues: number;
}

export interface COGroup {
  co_id?: number | null;
  co_name: string;
  co_designation: string;
  rows: ExecutiveCollectionRow[];
  totals: ExecutiveCollectionRow;
}

export interface TeamGroup {
  team_id?: number | null;
  team_name: string;
  director_name?: string | null;
  co_groups: COGroup[];
  totals: ExecutiveCollectionRow;
}

export interface ExecutiveCollectionReportResponse {
  report_date: string;
  date_display: string;
  month_display: string;
  date_range_label: string;
  days_elapsed: number;
  days_in_month: number;
  expect_from?: string | null;
  expect_to?: string | null;
  expected_label: string;
  teams: TeamGroup[];
  grand_total: ExecutiveCollectionRow;
}

export interface BulkUploadEmployeesResponse {
  total_rows: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  errors: string[];
  message: string;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
}

export interface Report {
  id: number;
  employee_id: number;
  report_date: string; // YYYY-MM-DD
  is_submitted: boolean;
  status?: string;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  employee_name?: string;
  notes?: string | null;
}


export type TimeSlot = "10_to_1" | "2_to_5" | "5_to_6";

export type LeadCategory =
  | "high_potential"
  | "potential"
  | "facebook"
  | "fair_leads"
  | "follow_up"
  | "reference"
  | "personal"
  | "other_not_reached"
  | "new_cold_leads"
  | "new_assignment";

export const LEAD_CATEGORIES: { key: LeadCategory; label: string }[] = [
  { key: "high_potential", label: "High Potential" },
  { key: "potential", label: "Potential" },
  { key: "facebook", label: "Facebook" },
  { key: "fair_leads", label: "Fair Leads" },
  { key: "follow_up", label: "Follow Up" },
  { key: "reference", label: "Reference" },
  { key: "personal", label: "Personal" },
  { key: "other_not_reached", label: "Other & Not Reached" },
  { key: "new_cold_leads", label: "New Cold Leads" },
  { key: "new_assignment", label: "New Assignment" },
];

export interface CallActivityEntry {
  id?: number;
  lead_category: LeadCategory;
  till_today_status: number | null;
  slot_10_to_1: number | null;
  slot_2_to_5: number | null;
  slot_5_to_6: number | null;
  total_dialed?: number | null;
  total_connected?: number | null;
  hp_count: number | null;
  p_count: number | null;
  fub_count: number | null;
  ni_count: number | null;
  notes?: string | null;
}

export interface ClientContactEntry {
  id?: string;
  client_name: string;
  phone_number?: string;
  category: "HP" | "P" | "FUB" | "NI" | "CX" | "Other";
  follow_up_date?: string;
  discussion_notes?: string;
}

export interface CallSlotTotals {


  total_dialed_10_to_1: number;
  total_dialed_2_to_5: number;
  total_dialed_5_to_6: number;
  total_dialed: number;
  total_connected: number;
  total_duration_minutes: number;
  total_hp: number;
  total_p: number;
  total_fub: number;
  total_ni: number;
}

export interface CategoryCarryForward {
  lead_category: string;
  prev_till_today: number;
  prev_hp: number;
  prev_p: number;
  prev_fub: number;
  prev_ni: number;
}

export interface CarryForwardInfo {
  employee_id: number;
  employee_name: string | null;
  previous_report_date: string | null;
  categories: Record<string, CategoryCarryForward>;
}

export interface CallActivityResponse {
  report_id: number;
  report_date: string;
  is_submitted: boolean;
  entries: CallActivityEntry[];
  totals: CallSlotTotals;
  whatsapp_package_text_count?: number;
  carry_forward?: CarryForwardInfo | null;
}

export type MeetingMetricType =
  | "outdoor_visit_count"
  | "outdoor_time_minutes"
  | "indoor_cx_count"
  | "indoor_cx_time_minutes"
  | "mg_time_minutes"
  | "team_meeting_time_minutes"
  | "fair_time_minutes";

export const MEETING_METRICS: {
  key: MeetingMetricType;
  label: string;
  unit: "count" | "minutes";
}[] = [
  { key: "outdoor_visit_count", label: "Number of Outdoor Visit", unit: "count" },
  { key: "outdoor_time_minutes", label: "Outdoor Time", unit: "minutes" },
  { key: "indoor_cx_count", label: "No. of Indoor CX", unit: "count" },
  { key: "indoor_cx_time_minutes", label: "Indoor Time with CX", unit: "minutes" },
  { key: "mg_time_minutes", label: "MG Time", unit: "minutes" },
  { key: "team_meeting_time_minutes", label: "Team Meeting Time", unit: "minutes" },
  { key: "fair_time_minutes", label: "Fair Duty Time", unit: "minutes" },
];

export interface MeetingActivityEntry {
  id?: number;
  metric_type: MeetingMetricType;
  till_today: number | null;
  slot_10_to_1: number | null;
  slot_2_to_5: number | null;
  slot_5_to_6: number | null;
  notes?: string | null;
}

export interface MeetingTotals {
  total_outdoor_visits: number;
  total_indoor_cx: number;
  total_meeting_minutes: number;
  formatted_duration: string;
}

export interface MeetingActivityResponse {
  report_id: number;
  report_date: string;
  is_submitted: boolean;
  entries: MeetingActivityEntry[];
  totals: MeetingTotals;
}

export type SalesCollectionCategory =
  | "new_sales_collection"
  | "new_sales_commit_payment_1"
  | "new_sales_commit_payment_2"
  | "new_sales_commit_payment_3"
  | "tb_collection"
  | "tb_commit_payment_1"
  | "tb_commit_payment_2"
  | "tb_commit_payment_3"
  | "emi_collection"
  | "emi_commit_payment_1"
  | "emi_commit_payment_2"
  | "emi_commit_payment_3"
  | "other_collection";

export const SALES_CATEGORIES: {
  key: SalesCollectionCategory;
  label: string;
  isCollection: boolean;
  group: "sales" | "tb" | "emi" | "other";
}[] = [
  { key: "new_sales_collection", label: "New Sales Collection", isCollection: true, group: "sales" },
  { key: "new_sales_commit_payment_1", label: "CX New Sales Commit Payment 1", isCollection: false, group: "sales" },
  { key: "new_sales_commit_payment_2", label: "New Sales Commit Payment 2", isCollection: false, group: "sales" },
  { key: "new_sales_commit_payment_3", label: "New Sales Commit Payment 3", isCollection: false, group: "sales" },
  { key: "tb_collection", label: "TB Collection", isCollection: true, group: "tb" },
  { key: "tb_commit_payment_1", label: "TB CX Commit Payment 1", isCollection: false, group: "tb" },
  { key: "tb_commit_payment_2", label: "TB CX Commit Payment 2", isCollection: false, group: "tb" },
  { key: "tb_commit_payment_3", label: "TB CX Commit Payment 3", isCollection: false, group: "tb" },
  { key: "emi_collection", label: "EMI Collection", isCollection: true, group: "emi" },
  { key: "emi_commit_payment_1", label: "EMI CX Commit Payment 1", isCollection: false, group: "emi" },
  { key: "emi_commit_payment_2", label: "EMI CX Commit Payment 2", isCollection: false, group: "emi" },
  { key: "emi_commit_payment_3", label: "EMI CX Commit Payment 3", isCollection: false, group: "emi" },
  { key: "other_collection", label: "Other Collection", isCollection: true, group: "other" },
];

export const PAYMENT_METHODS = [

  { key: "cash", label: "Cash" },
  { key: "cheque", label: "Cheque" },
  { key: "bkash", label: "bKash" },
  { key: "nagad", label: "Nagad" },
  { key: "rocket", label: "Rocket" },
  { key: "bank_transfer", label: "Bank Transfer (Online / BEFTN)" },
  { key: "pos", label: "POS / Card Payment" },
  { key: "other", label: "Other" },
] as const;

export type PaymentMethodKey = (typeof PAYMENT_METHODS)[number]["key"];

export interface RescheduleHistoryItem {
  old_date: string | null;
  new_date: string;
  reason: string;
  changed_at: string;
  changed_by: string;
}

export interface SalesCollectionEntry {
  id: number;
  report_id: number;
  category: SalesCollectionCategory;
  amount: number;
  /** the customer (lead), when the entry was made by picking one */
  lead_id?: number | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  payment_method?: string | null;
  payment_sequence?: number | null;
  reference?: string | null;
  notes?: string | null;
  expected_payment_date?: string | null;
  commitment_percentage?: number | null;
  reschedule_count?: number;
  reschedule_history?: RescheduleHistoryItem[] | null;
  created_at?: string;
}

/** POST /sales-collections/quick: one customer's money on one day (goes into that day's report) */
export interface QuickEntryLine {
  category: SalesCollectionCategory;
  amount: number;
  expected_payment_date?: string | null;
  payment_method?: string | null;
  /** commitments only: how sure the customer is (10-100) */
  commitment_percentage?: number | null;
}

export interface QuickEntryPayload {
  entry_date: string;
  employee_id?: number;
  lead_id?: number;
  customer_name?: string;
  customer_phone?: string;
  reference?: string;
  notes?: string;
  lines: QuickEntryLine[];
}

export interface QuickEntryResult {
  report_id: number;
  report_date: string;
  entries: SalesCollectionEntry[];
  lead_id?: number | null;
  lead_onboarded?: boolean | null;
  /** a New Sale for a customer not onboarded yet: offer to onboard (never automatic) */
  suggest_onboard: boolean;
}

export interface LeadPaymentItem {
  id: number;
  report_date: string;
  category: SalesCollectionCategory;
  amount: number;
  expected_payment_date?: string | null;
  payment_method?: string | null;
  employee_name?: string | null;
}

export interface CommitmentItem {
  id: number;
  report_id: number;
  report_date: string;
  employee_id: number;
  employee_name?: string | null;
  category: string;
  amount: number;
  customer_name?: string | null;
  customer_phone?: string | null;
  expected_payment_date?: string | null;
  commitment_percentage?: number | null;
  reschedule_count: number;
  reschedule_history?: RescheduleHistoryItem[] | null;
  payment_method?: string | null;
  reference?: string | null;
  notes?: string | null;
  status: "due_today" | "overdue" | "upcoming" | "no_date";
}

export interface CommitmentPipelineResponse {
  total_promised_amount: number;
  total_commitments: number;
  rescheduled_count: number;
  items: CommitmentItem[];
}

export interface FinancialTotals {
  actual_collection_total: number;
  sales_commitment_total: number;
  tb_collection_total: number;
  tb_commitment_total: number;
  emi_collection_total: number;
  grand_total_collections: number;
  grand_total_commitments: number;
}

export interface SalesCollectionResponse {
  report_id: number;
  report_date: string;
  is_submitted: boolean;
  entries: SalesCollectionEntry[];
  totals: FinancialTotals;
}

export interface RedFlagEmployeeItem {
  employee_id: number;
  employee_name: string;
  username: string;
  report_date: string;
  report_id: number;
  total_dialed: number;
  threshold: number;
  deficit: number;
  outdoor_visits: number;
  indoor_cx: number;
  status: string;
}

export interface DashboardSummary {
  period_start: string;
  period_end: string;
  total_reports: number;
  submitted_reports: number;
  total_calls_dialed: number;
  total_calls_connected: number;
  connection_rate_pct: number | null;
  total_call_duration_minutes: number;
  total_meeting_time_minutes: number;
  total_outdoor_visits: number;
  total_indoor_cx: number;
  actual_collection_bdt: number;
  commitments_bdt: number;
  tb_collection_bdt: number;
  tb_commitments_bdt: number;
  emi_collection_bdt: number;
  new_sales_collection_bdt?: number;
  sales_commitments_bdt?: number;
  total_new_sales?: number;
  by_category: Record<string, { dialed: number; connected: number; duration_min: number }>;
  by_slot: Record<string, { dialed: number }>;
  red_flagged_count?: number;
  red_flagged_reports?: RedFlagEmployeeItem[];
}

export interface DailyTarget {
  id: number;
  employee_id: number | null;
  effective_from?: string | null;
  target_date: string | null;
  dialed_calls_target: number | null;
  connected_calls_target: number | null;
  call_duration_minutes_target?: number | null;
  outdoor_visits_target: number | null;
  outdoor_visit_target?: number | null;
  meeting_minutes_target: number | null;
  meeting_hours_target?: number | null;
  sales_amount_target: number | null;
  sales_target?: number | null;
  collection_amount_target: number | null;
  tb_target?: number | null;
  emi_target?: number | null;
  monthly_sales_target?: number | null;
  monthly_collection_target?: number | null;
  monthly_emi_target?: number | null;
  monthly_dialed_calls_target?: number | null;
  monthly_connected_calls_target?: number | null;
  monthly_outdoor_visits_target?: number | null;
  monthly_meeting_hours_target?: number | null;
  created_at: string;
  updated_at: string;
}

export interface SystemSetting {
  id: number;
  namespace: string;
  key: string;
  value: string;
  description?: string | null;
}

export interface ReminderItem {
  id: string;
  type: "follow_up_today" | "follow_up_overdue" | "report_submission" | "commitment_due" | "slot_nudge" | "lead_pipeline_risk" | "dialing_red_flag" | string;
  severity: "urgent" | "warning" | "info";
  title: string;
  message: string;
  client_name?: string | null;
  phone_number?: string | null;
  category?: string | null;
  date?: string | null;
  link?: string | null;
  action_label?: string | null;
}

export interface ReminderSummary {
  total_count: number;
  follow_ups_today_count: number;
  overdue_count: number;
  unsubmitted_report: boolean;
  slot_nudge?: string | null;
}

export interface RemindersResponse {
  summary: ReminderSummary;
  reminders: ReminderItem[];
}

export interface EmployeeLeaderboardItem {
  rank: number;
  employee_id: number;
  employee_name: string;
  username: string;
  reports_count: number;
  dialed_calls: number;
  dialed_target: number;
  dialed_pct: number;
  base_dialed_target?: number;
  call_reduction?: number;
  indoor_cx_count?: number;
  connected_calls: number;
  connected_target: number;
  connected_pct: number;
  outdoor_visits: number;
  outdoor_target: number | null; // null = no outdoor target set
  outdoor_pct: number | null;
  meeting_minutes: number;
  actual_collections: number;
  collection_target: number;
  collection_pct: number;
  overall_score_pct: number;
  status: "achieved" | "on_track" | "needs_attention" | "behind_pace";
  base_collection_target?: number;
  carry_forward_deficit?: number;
  monthly_collection_target?: number;
  month_to_date_collected?: number;
  is_red_flagged?: boolean;
  red_flag_days_count?: number;
}

export interface KPIChampion {
  title: string;
  metric: string;
  employee_name: string;
  value: string;
}

export interface PerformanceLeaderboardResponse {
  period_start: string;
  period_end: string;
  team_overall_score_pct: number;
  champions: KPIChampion[];
  rankings: EmployeeLeaderboardItem[];
}

export type NoticeType = "text" | "pdf";
export type NoticeStatus = "published" | "pending_approval" | "rejected";
export type NoticePriority = "normal" | "important" | "urgent";

export interface Notice {
  id: number;
  title: string;
  notice_type: NoticeType;
  content?: string | null;
  file_url?: string | null;
  file_name?: string | null;
  status: NoticeStatus;
  priority: NoticePriority;
  created_by_id?: number | null;
  created_by_name?: string | null;
  approved_by_id?: number | null;
  approved_by_name?: string | null;
  approval_note?: string | null;
  approved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  actual_collection_bdt: number;
  new_sales_collection_bdt: number;
  emi_collection_bdt: number;
  commitments_bdt: number;
  cumulative_collection_bdt: number;
  cumulative_commitments_bdt: number;
}

export interface FinancialTrendResponse {
  period_start: string;
  period_end: string;
  total_actual_collection_bdt: number;
  total_commitments_bdt: number;
  total_new_sales_collection_bdt: number;
  total_emi_collection_bdt: number;
  monthly_target_bdt: number;
  month_to_date_collected_bdt: number;
  monthly_pace_pct: number;
  expected_pace_pct: number;
  pace_status: "ahead_of_pace" | "on_pace" | "behind_pace";
  days_in_month: number;
  days_elapsed: number;
  days_remaining: number;
  daily_current_run_rate_bdt: number;
  daily_run_rate_needed_bdt: number;
  projected_month_end_bdt: number;
  projected_achievement_pct: number;
  trend: DailyTrendPoint[];
}

export interface PerformanceIntervalSummary {
  label: string;
  end_day: number;
  new_sales: number;
  actual_tb?: number;
  emi: number;
  total_collection: number;
  total_lead: number;
  fair_lead: number;
  fb_lead: number;
  hp: number;
  p: number;
  fup: number;
  outdoor_visits: number;
  indoor_cx: number;
  total_calls?: number;
  sold_fair?: number;
  sold_fb?: number;
  sold_other?: number;
  gl?: string | null;
  hold?: number;
  cancel?: number;
  total_lead_hp_p?: number;
  is_manual?: boolean;
  admin_notes?: string | null;
}

export interface EmployeeMonthlyPerformance {
  employee_id: number;
  employee_name: string;
  position: string;
  month: string;
  target_sales: number;
  target_collection: number;
  actual_new_sales: number;
  actual_emi: number;
  actual_tb: number;
  total_collection: number;
  total_lead: number;
  fair_lead: number;
  fb_lead: number;
  hp: number;
  p: number;
  fup: number;
  total_calls?: number;
  prediction_sold_fair: number;
  prediction_sold_fb: number;
  prediction_sold_other: number;
  gl?: string | null;
  prediction_hold: number;
  prediction_cancel: number;
  total_lead_hp_p?: number;
  outdoor_visits?: number;
  indoor_cx?: number;
  tl_name?: string | null;
  co_name?: string | null;
  team_name?: string | null;
  total_fair_lead?: number;
  total_fb_lead?: number;
  marking_score?: number | null;
  sheet_score?: number | null;
  call_score?: number | null;
  planned_leave?: number | null;
  unauthorized_leave?: number | null;
  prediction_amount?: number | null;
  emi_due_monthly?: number | null;
  emi_client_count?: number | null;
  emi_hold_amount?: number | null;
  emi_cancel_amount?: number | null;
  tb_due_amount?: number | null;
  tb_client_count?: number | null;
  tb_share_count?: number | null;
  tb_hold_amount?: number | null;
  tb_cancel_amount?: number | null;
  intervals: PerformanceIntervalSummary[];
  history_months?: EmployeeMonthlyPerformance[];
}

export interface CustomerCollectionItem {
  id: number;
  customer_code?: string;
  customer_name: string;
  customer_phone?: string | null;
  paid_amount: number;
  unpaid_amount: number;
  collection_date?: string | null;
  in_out_plan: string;
  date_1?: string | null;
  date_2?: string | null;
  new_sales_amount: number;
  tb_amount: number;
  emi_amount: number;
  next_collection_date?: string | null;
  next_collection_date_2?: string | null;
  lead_status: string;
  lead_source?: string | null;
  lead_source_date?: string | null;
  total_collection: number;
  collection_probability?: number | null;
  remarks?: string | null;
  employee_id: number;
  employee_name: string;
}

export interface PerformanceCollectionSummaryTotals {
  total_target: number;
  total_new_sales: number;
  total_emi: number;
  total_tb: number;
  total_collection: number;
  total_paid: number;
  total_unpaid: number;
  total_leads: number;
  total_fair_leads: number;
  total_fb_leads: number;
  total_hp: number;
  total_p: number;
  total_fup: number;
}

export interface PerformanceCollectionReportResponse {
  month: string;
  date_from: string;
  date_to: string;
  /** true for a Daily / Date-range view: targets cover only period_days */
  is_partial_period?: boolean;
  period_days?: number;
  monthly_performances: EmployeeMonthlyPerformance[];
  customer_collections: CustomerCollectionItem[];
  company_intervals?: PerformanceIntervalSummary[];
  summary: PerformanceCollectionSummaryTotals;
}

export interface MilestoneCheckpointItem {
  checkpoint_day: number;
  label?: string;
  new_sales: number;
  actual_tb?: number;
  emi: number;
  total_collection?: number;
  total_lead?: number;
  fair_lead?: number;
  fb_lead?: number;
  hp?: number;
  p?: number;
  fup?: number;
  outdoor_visits?: number;
  indoor_cx?: number;
  total_calls?: number;
  sold_fair?: number;
  sold_fb?: number;
  sold_other?: number;
  gl?: string | null;
  hold?: number;
  cancel?: number;
  admin_notes?: string | null;
}

export interface MilestoneCheckpointsBulkSaveRequest {
  month: string;
  employee_id?: number | null;
  checkpoints: MilestoneCheckpointItem[];
}

export interface MilestoneCheckpointRead {
  id: number;
  month: string;
  employee_id?: number | null;
  checkpoint_day: number;
  label: string;
  new_sales: number;
  actual_tb?: number;
  emi: number;
  total_collection: number;
  total_lead: number;
  fair_lead: number;
  fb_lead: number;
  hp: number;
  p: number;
  fup: number;
  outdoor_visits: number;
  indoor_cx: number;
  total_calls?: number;
  sold_fair?: number;
  sold_fb?: number;
  sold_other?: number;
  gl?: string | null;
  hold?: number;
  cancel?: number;
  admin_notes?: string | null;
  is_manual: boolean;
  updated_by_id?: number | null;
}

export interface CustomerTransactionItem {
  id: number;
  report_date: string;
  category: string;
  amount: number;
  paid_amount: number;
  unpaid_amount: number;
  payment_method?: string | null;
  expected_payment_date?: string | null;
  reschedule_count?: number;
  reschedule_history?: RescheduleHistoryItem[] | null;
  notes?: string | null;
  employee_name?: string | null;
}

export interface CustomerDetailResponse {
  customer_code: string;
  customer_name: string;
  customer_phone?: string | null;
  lead_status: string;
  lead_source?: string | null;
  lead_source_date?: string | null;
  total_paid: number;
  total_unpaid: number;
  total_collection: number;
  new_sales_amount: number;
  emi_amount: number;
  tb_amount: number;
  next_collection_date?: string | null;
  next_collection_date_2?: string | null;
  assigned_employees: string[];
  transactions: CustomerTransactionItem[];
}

// ─── Lead-wise Calling Workflow Types ──────────────────────────────────────────

/** new_assignment = leads the Sunset CRM assigned (pulled by the server).
 *  reassigned = Call page box for junk leads given out (a filter, not a real lead source) */
export type WorkflowLeadSource = "fb_lead" | "fair_lead" | "cold_lead" | "reference" | "personal" | "new_assignment" | "reassigned";
/** new = New Assignment lead not called yet (never a call result) */
export type WorkflowLeadStatus = "new" | "hp" | "p" | "fup" | "ni" | "nr";

export interface LeadCallLog {
  id: number;
  lead_id: number;
  caller_id: number;
  caller_name?: string | null;
  from_status?: string | null;
  to_status: string;
  called_at: string;
  call_duration_seconds?: number | null;
  notes?: string | null;
}

export interface WorkflowLead {
  id: number;
  name: string;
  phone: string;
  source: WorkflowLeadSource;
  status: WorkflowLeadStatus;
  assigned_to_id: number;
  assigned_to_name?: string | null;
  created_by_id?: number | null;
  lead_date: string;
  last_called_at?: string | null;
  total_calls_count: number;
  notes?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  latest_call?: LeadCallLog | null;
  call_logs?: LeadCallLog[];
  delegated_to_id?: number | null;
  delegated_to_name?: string | null;
  delegated_at?: string | null;
  delegation_notes?: string | null;
  is_delegated_to_me?: boolean | null;
  is_delegated_by_me?: boolean | null;
  is_onboarded?: boolean;
  onboarded_at?: string | null;
  onboarded_by_id?: number | null;
  onboarded_by_name?: string | null;
  onboard_response?: string | null;
  /** Deed request sent to the CR portal (booking done) */
  deed_requested_at?: string | null;
  deed_requested_by_name?: string | null;
  deed_request_note?: string | null;
  /** the portal's answer: "HTTP 200: …" when it took the request */
  deed_request_response?: string | null;
  fair_id?: number | null;
  fair_name?: string | null;
  /** New Assignment leads: details from the Sunset CRM */
  crm_lead_code?: string | null;
  crm_source?: string | null;
  crm_project?: string | null;
  crm_area?: string | null;
  /** Lead Exchange: when the holder got it (14 h to dial, 24 h after a move) and how often it moved */
  exchange_assigned_at?: string | null;
  exchange_count?: number;
  /** Junk lead (100+ dials by 20+ people, NI) and when it was given out again */
  junk_at?: string | null;
  junk_given_at?: string | null;
}

export interface LeadOnboardResponse {
  success: boolean;
  message: string;
  lead: WorkflowLead;
  webhook_dispatched?: boolean;
  webhook_status_code?: number | null;
  webhook_error?: string | null;
}

export interface OnboardedLeadsSummary {
  total_onboarded: number;
  onboarded_today: number;
  onboarded_this_month: number;
}

export interface OnboardedLeadsListResponse {
  items: WorkflowLead[];
  total: number;
  limit: number;
  offset: number;
  summary: OnboardedLeadsSummary;
}

export interface LeadDelegatePayload {
  delegated_to_id: number;
  notes?: string;
}

export interface BulkLeadDelegatePayload {
  lead_ids?: number[];
  delegated_to_id: number;
  notes?: string;
}

export interface BulkRevokeDelegatePayload {
  lead_ids?: number[];
}

export interface LeadStatusCounts {
  new?: number;
  hp: number;
  p: number;
  fup: number;
  ni: number;
  nr: number;
  total: number;
}

export interface LeadSummaryResponse {
  fb_lead: LeadStatusCounts;
  fair_lead: LeadStatusCounts;
  cold_lead: LeadStatusCounts;
  reference: LeadStatusCounts;
  personal?: LeadStatusCounts;
  new_assignment?: LeadStatusCounts;
  reassigned?: LeadStatusCounts;
  total_active_leads: number;
  today_calls_made: number;
}

export interface LeadCallOutcomePayload {
  new_status: WorkflowLeadStatus;
  call_duration_seconds?: number;
  notes?: string;
  /** "whatsapp" when dialed through WhatsApp — counted as WP Calls in the Monthly Tracker */
  channel?: "phone" | "whatsapp";
}

export interface CreateLeadPayload {
  name: string;
  phone: string;
  source: WorkflowLeadSource;
  status?: WorkflowLeadStatus;
  assigned_to_id?: number;
  notes?: string;
}

export interface LeadTransferPreview {
  from_employee_id: number;
  from_employee_name: string;
  total_leads: number;
  hp_count: number;
  p_count: number;
  fup_count: number;
  ni_count: number;
  nr_count: number;
  source_counts: Record<string, number>;
}

export interface LeadTransferPayload {
  from_employee_id: number;
  to_employee_id: number;
  lead_ids?: number[];
  statuses?: string[];
  sources?: string[];
  reason?: string;
}

export interface LeadTransferResponse {
  success: boolean;
  transferred_count: number;
  from_employee_name: string;
  to_employee_name: string;
  message: string;
}

export interface LeadTransferLog {
  id: number;
  lead_id: number;
  lead_name?: string | null;
  lead_phone?: string | null;
  from_employee_id: number;
  from_employee_name?: string | null;
  to_employee_id: number;
  to_employee_name?: string | null;
  transferred_by_id: number;
  transferred_by_name?: string | null;
  lead_status_at_transfer?: string | null;
  reason?: string | null;
  transferred_at: string;
}

export interface EmployeePipelineItem {
  id: number;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  designation?: string | null;
  role: string;
  team_id?: number | null;
  team_name?: string | null;
  director_name?: string | null;
  manager_name?: string | null;
  is_active: boolean;
  total_leads: number;
  hp_count: number;
  p_count: number;
  fup_count: number;
  ni_count: number;
  nr_count: number;
  workload_level: "available" | "optimal" | "heavy" | "overloaded";
  source_counts: Record<string, number>;
  sample_leads?: Array<Record<string, any>>;
}

export interface PipelineOverview {
  total_leads: number;
  hp_count: number;
  p_count: number;
  fup_count: number;
  ni_count: number;
  nr_count: number;
  unassigned_leads: number;
  total_executives: number;
}

export interface LeadPipelineSummaryResponse {
  overview: PipelineOverview;
  employees: EmployeePipelineItem[];
  unassigned_samples: Array<{
    id: number;
    name: string;
    phone: string;
    source: string;
    status: string;
    created_at?: string;
  }>;
}

export interface CrmPipelineExecutive {
  name: string;
  total_leads: number;
  hp_count: number;
  p_count: number;
  fup_count: number;
  other_count: number;
  status_breakdown?: Record<string, number>;
  source_breakdown?: Record<string, number>;
  projects: string[];
  lead_samples: Array<{
    id: string | number;
    name: string;
    phone: string;
    project?: string;
    status: string;
    source?: string;
    created_at?: string;
    badge?: string;
    lead_cat_id?: string | number;
    raw_keys?: any;
    crm_link?: string;
  }>;
  leads?: Array<{
    id: string | number;
    name: string;
    phone: string;
    project?: string;
    status: string;
    source?: string;
    created_at?: string;
    badge?: string;
    lead_cat_id?: string | number;
    crm_link?: string;
  }>;
}

export interface CrmPipelineSummaryResponse {
  success: boolean;
  error?: string;
  time_range?: string;
  from_date?: string;
  to_date?: string;
  is_complete_range?: boolean;
  total_crm_leads?: number;
  analyzed_count: number;
  total_hp: number;
  total_p: number;
  total_fup: number;
  total_other: number;
  status_counts?: Record<string, number>;
  source_counts?: Record<string, number>;
  sources_found?: string[];
  unassigned_count: number;
  unassigned_leads: Array<{
    id: string | number;
    name: string;
    phone: string;
    project?: string;
    status: string;
    source?: string;
    created_at?: string;
    crm_link?: string;
  }>;
  executives: CrmPipelineExecutive[];
  statuses_found: string[];
  fetched_at?: string;
  synced_at?: string;
  from_cache?: boolean;
  is_full_sync?: boolean;
}

export type OutdoorVisitType =
  | "client_site"
  | "fair"
  | "indoor"
  | "indoor_cx"
  | "outdoor"
  | "team"
  | "mg";

export interface OutdoorVisitLog {
  id: number;
  report_id?: number | null;
  employee_id: number;
  employee_name?: string | null;
  visit_date: string;
  visit_type: OutdoorVisitType;
  title?: string | null;
  departure_time?: string | null;
  return_time?: string | null;
  duration_minutes: number;
  status: "in_progress" | "completed" | "cancelled";
  is_present: boolean;
  notes?: string | null;
  cancel_reason?: string | null;
  // Customer met (indoor / outdoor) and why an onboarded one came
  lead_id?: number | null;
  lead_name?: string | null;
  lead_phone?: string | null;
  lead_source?: string | null;
  lead_status?: string | null;
  lead_is_onboarded?: boolean | null;
  purpose?: MeetingPurpose | null;
  // Indoor headcount
  client_count?: number | null;
  guest_count?: number | null;
  extra_client_count?: number | null;
  extra_guest_count?: number | null;
  old_client_count?: number | null;
  new_client_count?: number | null;
  created_at?: string;
}

export type MeetingPurpose = "emi" | "tb" | "new_share" | "visit" | "payment_collection";

export interface MeetingHeadcount {
  client_count?: number | null;
  guest_count?: number | null;
  extra_client_count?: number | null;
  extra_guest_count?: number | null;
}

export interface OutdoorVisitUpdatePayload extends MeetingHeadcount {
  visit_date?: string;
  visit_type?: OutdoorVisitType;
  title?: string | null;
  departure_time?: string | null;
  return_time?: string | null;
  notes?: string | null;
  lead_id?: number | null;
  purpose?: MeetingPurpose | null;
  lead_status?: WorkflowLeadStatus;
  status?: "completed" | "cancelled";
  cancel_reason?: string | null;
}

export interface MeetingCustomer {
  id: number;
  name: string;
  phone: string;
  source: string;
  status: string;
  is_onboarded: boolean;
  onboarded_at?: string | null;
  last_meeting_date?: string | null;
}

export interface MeetingCustomersResponse {
  items: MeetingCustomer[];
  total: number;
  counts: Record<string, { hp: number; p: number; fup: number; total: number }>;
}

export interface FairStartPayload {
  visit_date?: string;
  title?: string;
  departure_time?: string;
  notes?: string;
  employee_id?: number;
}

export interface FairReturnPayload {
  log_id?: number;
  return_time?: string;
  notes?: string;
}

export interface MeetingStartPayload {
  visit_date?: string;
  visit_type: OutdoorVisitType;
  title?: string;
  departure_time?: string;
  notes?: string;
  employee_id?: number;
}

export interface MeetingEndPayload {
  log_id?: number;
  return_time?: string;
  notes?: string;
}

export interface OutdoorVisitCreatePayload {
  visit_date?: string;
  visit_type: OutdoorVisitType;
  title?: string;
  departure_time?: string;
  return_time?: string;
  duration_minutes?: number;
  status?: string;
  is_present?: boolean;
  notes?: string;
  employee_id?: number;
  lead_id?: number;
  purpose?: MeetingPurpose;
  client_count?: number;
  guest_count?: number;
  extra_client_count?: number;
  extra_guest_count?: number;
}



/** POST /teams/hierarchy/import: what the file would change (or did) */
export interface HierarchyImportResult {
  rows: number;
  changes: { row: number; username: string; name: string; changes: Partial<Record<"group" | "role" | "reports_to", [string | null, string | null]>> }[];
  unchanged: number;
  new_groups: string[];
  director_changes: { group: string; from: string | null; to: string }[];
  errors: { row: number; message: string }[];
  applied: boolean;
}
