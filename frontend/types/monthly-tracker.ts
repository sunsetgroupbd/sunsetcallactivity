/** Monthly Tracker (per-employee scorecard) — mirrors backend app/schemas/monthly_tracker.py */

export interface TrackerHeader {
  employee_id: number;
  name: string;
  job_id: string;
  tl_name?: string | null;
  co_name?: string | null;
  position: string;
  team_name?: string | null;
  fb_lead: number;
  fair_lead: number;
  other_lead: number;
  total_lead: number;
  twd: number;
  total_present?: number | null;
  monthly_target: number;
}

export interface TrackerPortfolio {
  emi_client?: number | null;
  emi_monthly?: number | null;
  emi_collected: number;
  emi_irregular?: number | null;
  emi_irregular_amount?: number | null;
  emi_regular?: number | null;
  tb_cl_qnty?: number | null;
  tb_sh_qnty?: number | null;
  tb_sh_price?: number | null;
  tb_sh_col?: number | null;
  tb_sh_dues?: number | null;
  irtb_cl_qnty?: number | null;
  irtb_cl_sh_price?: number | null;
  irtb_sh_col?: number | null;
  irtb_sh_dues?: number | null;
  ctb_cl_qnty?: number | null;
  ctb_cl_sh_price?: number | null;
  ctb_sh_col?: number | null;
  ctb_sh_dues?: number | null;
  auto_fields: string[];
}

export interface TrackerScores {
  sheet: number;
  call: number;
  call_part: number;
  wp_part: number;
  indoor: number;
  outdoor: number;
  sales: number;
  attendance: number;
  marking: number;
  elapsed_working_days: number;
  call_target: number;
  wp_target: number;
  sheet_scores_given: number;
}

export interface TrackerMetricsRow {
  label: string;
  tg: number;
  new_sales: number;
  tb: number;
  emi: number;
  hp?: number | null;
  p?: number | null;
  fup?: number | null;
  total_active_lead?: number | null;
  total_calls: number;
  wp_calls: number;
  wp_text: number;
  hold?: number | null;
  cancel?: number | null;
  in_done: number;
  out_done: number;
  sold_fair: number;
  sold_fb: number;
  sold_other: number;
  sheet_score?: number | null;
  is_future: boolean;
}

export interface TrackerPlanRow {
  customer_key: string;
  customer_name: string;
  customer_phone?: string | null;
  project?: string | null;
  package_name?: string | null;
  unit?: string | null;
  paid: number;
  unpaid: number;
  collection_date?: string | null;
  next_date_1?: string | null;
  next_date_2?: string | null;
  in_out_plan?: string | null;
  date_1?: string | null;
  date_2?: string | null;
  is_new_sales: boolean;
  tb_amount: number;
  emi_amount: number;
  lead_status?: string | null;
  prob_pct?: number | null;
  expected: number;
  remarks?: string | null;
}

export interface TrackerPlanTotals {
  count: number;
  paid: number;
  unpaid: number;
  expected: number;
  tb: number;
  emi: number;
}

export interface EmployeeTracker {
  header: TrackerHeader;
  portfolio: TrackerPortfolio;
  scores: TrackerScores;
  monthly_rows: TrackerMetricsRow[];
  weekly_rows: TrackerMetricsRow[];
  plan_rows: TrackerPlanRow[];
  plan_totals: TrackerPlanTotals;
  /** Daily / range view: totals for the selected period */
  period_row?: TrackerMetricsRow | null;
}

export interface MonthlyTrackerResponse {
  month: string;
  month_label: string;
  as_of: string;
  twd: number;
  twd_is_default: boolean;
  date_from?: string | null;
  date_to?: string | null;
  is_partial_period?: boolean;
  period_days?: number;
  period_label?: string;
  trackers: EmployeeTracker[];
}

export interface MonthlyInputValues {
  total_present?: number | null;
  emi_client?: number | null;
  emi_monthly?: number | null;
  emi_irregular?: number | null;
  emi_irregular_amount?: number | null;
  tb_cl_qnty?: number | null;
  tb_sh_qnty?: number | null;
  tb_sh_price?: number | null;
  tb_sh_col?: number | null;
  irtb_cl_qnty?: number | null;
  irtb_cl_sh_price?: number | null;
  irtb_sh_col?: number | null;
  ctb_cl_qnty?: number | null;
  ctb_cl_sh_price?: number | null;
  ctb_sh_col?: number | null;
}

export interface CheckpointInputValues {
  checkpoint_day: number;
  label: string;
  sheet_score?: number | null;
  hold?: number | null;
  cancel?: number | null;
}

export interface ClientPlanInputValues {
  customer_key: string;
  customer_name: string;
  paid: number;
  unpaid: number;
  collection_date?: string | null;
  project?: string | null;
  package_name?: string | null;
  unit?: string | null;
  in_out_plan?: string | null;
  date_1?: string | null;
  date_2?: string | null;
}

export interface TrackerInputsResponse {
  month: string;
  employee_id: number;
  employee_name: string;
  twd: number;
  twd_is_default: boolean;
  monthly: MonthlyInputValues;
  checkpoints: CheckpointInputValues[];
  plan_rows: ClientPlanInputValues[];
  auto: { emi_client: number; emi_collected: number; tb_cl_qnty: number; tb_sh_col: number };
}

export interface TrackerInputsSave {
  month: string;
  employee_id: number;
  monthly: MonthlyInputValues;
  checkpoints: CheckpointInputValues[];
  plan_rows: ClientPlanInputValues[];
}
