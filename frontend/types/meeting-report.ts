/** Meeting Report (admin): GET /meetings/report */

export interface MeetingTotals {
  meetings: number;
  indoor: number;
  outdoor: number;
  fair: number;
  team: number;
  mg: number;
  minutes: number;
  customers: number;
  new_customer_meetings: number;
  onboarded_meetings: number;
  emi: number;
  tb: number;
  new_share: number;
  visit: number;
  payment_collection: number;
  clients: number;
  guests: number;
  extra_clients: number;
  extra_guests: number;
  cancelled: number;
  indoor_minutes: number;
  outdoor_minutes: number;
  team_minutes: number;
  mg_minutes: number;
  fair_minutes: number;
  indoor_new: number;
  indoor_onboarded: number;
  outdoor_new: number;
  outdoor_onboarded: number;
  indoor_cancelled: number;
  outdoor_cancelled: number;
}

export interface EmployeeMeetingRow extends MeetingTotals {
  employee_id: number;
  employee_name: string;
  designation?: string | null;
}

export interface MeetingDetail {
  id: number;
  employee_id: number;
  employee_name: string;
  visit_date: string;
  visit_type: string;
  status: string;
  title?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_source?: string | null;
  customer_status?: string | null;
  onboarded?: boolean | null;
  purpose?: string | null;
  start?: string | null;
  end?: string | null;
  minutes: number;
  clients?: number | null;
  guests?: number | null;
  extra_clients?: number | null;
  extra_guests?: number | null;
  cancel_reason?: string | null;
}

export interface MeetingReportResponse {
  date_from: string;
  date_to: string;
  totals: MeetingTotals;
  rows: EmployeeMeetingRow[];
  meetings: MeetingDetail[];
  meetings_truncated: boolean;
}
