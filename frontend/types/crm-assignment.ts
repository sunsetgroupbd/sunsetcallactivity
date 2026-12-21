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
}

export interface CrmSyncStatus {
  configured: boolean;
  /** "settings" = token saved on the Settings page, "server" = set in the server .env */
  connected_by: "settings" | "server" | null;
  every_minutes: number;
  last: CrmSyncResult | null;
}
