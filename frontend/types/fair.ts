/** Fairs (admin) and bulk fair-lead entry: GET/POST /fairs, /fairs/leads/* */
import type { WorkflowLeadStatus } from "@/types";

export interface Fair {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  place?: string | null;
  is_active: boolean;
  /** Why the fair is held (from the CRM) */
  description?: string | null;
  /** Set when the fair comes from the Sunset CRM: name and dates are changed there */
  crm_id?: string | null;
  /** Set when the fair was deleted in the CRM; then it can be deleted here if no lead uses it */
  crm_removed_at?: string | null;
}

export interface FairPayload {
  name: string;
  start_date: string;
  end_date: string;
  place?: string | null;
  is_active?: boolean;
}

export interface FairStats {
  total: number;
  hp: number;
  p: number;
  fup: number;
  ni: number;
  nr: number;
  onboarded: number;
  no_name: number;
}

export interface FairReportRow extends Fair {
  stats: FairStats;
  executives: number;
}

export interface FairReport {
  fairs: FairReportRow[];
  no_fair: FairStats;
}

export interface ExistingPhone {
  phone: string;
  lead_name: string;
  owner_name?: string | null;
  mine: boolean;
}

export interface PhoneCheckResult {
  new: string[];
  invalid: string[];
  repeated: string[];
  existing: ExistingPhone[];
}

export interface FairLeadItem {
  id: number;
  phone: string;
  name: string;
  status: WorkflowLeadStatus;
  fair_id?: number | null;
  fair_name?: string | null;
  lead_date: string;
}

export interface FairLeadsCreated {
  created: FairLeadItem[];
  check: PhoneCheckResult;
}

export interface FairLeadsList {
  items: FairLeadItem[];
  no_name: number;
  no_fair: number;
}

export interface FairLeadDetail {
  id: number;
  name?: string;
  status?: WorkflowLeadStatus;
}
