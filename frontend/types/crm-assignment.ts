/** Sunset CRM New Assignment sync (GET /crm-assignments/status, POST /crm-assignments/sync) */

export interface CrmUnmatchedLead {
  lead_code: string | null;
  /** The SR's Job ID in the CRM; no active employee here has this Employee ID */
  job_id: string | null;
  sr_name: string | null;
}

export interface CrmSyncResult {
  ok: boolean;
  error: string | null;
  synced_at?: string;
  received?: number;
  created?: number;
  updated?: number;
  invalid?: number;
  unmatched?: CrmUnmatchedLead[];
  /** All assigned leads (FB, Fair, Personal, ...) pulled after New Assignment; null if not reached */
  assigned?: CrmAssignedResult | null;
  assigned_error?: string | null;
}

export interface CrmAssignedResult {
  received?: number;
  created?: number;
  /** typed in here by hand already: linked to the CRM lead, not added twice */
  linked?: number;
  /** the CRM gave it to another executive */
  moved?: number;
  /** deleted / junked / unassigned in the CRM */
  hidden?: number;
  shown?: number;
  skipped_new?: number;
  invalid?: number;
  unmatched?: CrmUnmatchedLead[];
  /** CRM source names that fell to Cold leads */
  unknown_sources?: string[];
  first_run?: boolean;
}

export interface CrmSyncStatus {
  configured: boolean;
  /** "settings" = token saved on the Settings page, "server" = set in the server .env */
  connected_by: "settings" | "server" | null;
  every_minutes: number;
  last: CrmSyncResult | null;
}
