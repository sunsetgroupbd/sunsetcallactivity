/** Lead Exchange and Junk leads: GET /lead-exchange/summary, GET /lead-exchange/junk, POST /lead-exchange/run, POST /lead-exchange/junk/assign */

export type ExchangeKind = "team" | "company" | "ni" | "junk" | "junk_admin";

export interface LeadExchangeRow {
  id: number;
  lead_id: number;
  lead_name: string | null;
  lead_phone: string;
  from_name: string | null;
  to_name: string | null;
  kind: ExchangeKind;
  at: string | null;
}

/** A junk lead not given out yet */
export interface JunkLeadRow {
  id: number;
  name: string | null;
  phone: string;
  source: string;
  holder_name: string | null;
  total_calls: number;
  exchange_count: number;
  junk_at: string | null;
}

export interface JunkLeadsResponse {
  waiting: JunkLeadRow[];
  given: LeadExchangeRow[];
}

export interface LeadExchangeRun {
  ok: boolean;
  error: string | null;
  ran_at: string;
  exchange?: { started: number; checked: number; team: number; company: number; stuck: number };
  ni_exchange?: { checked: number; team: number; company: number; moved: number; junk: number; waiting: number };
  junk_marked?: number;
  junk_given?: number;
}

export interface LeadExchangeSummary {
  days: number;
  exchanged_team: number;
  exchanged_company: number;
  exchanged_ni: number;
  junk_given: number;
  junk_pool: number;
  waiting_for_dial: number;
  new_joiners: { id: number; full_name: string; joined: string; junk_received: number }[];
  recent: LeadExchangeRow[];
  rules: {
    dial_hours: number;
    next_dial_hours: number;
    team_days: number;
    ni_hours: number;
    ni_per_day: number;
    junk_ni_people: number;
    new_joiner_days: number;
    junk_per_day: number;
    max_pending: number;
  };
  last_run: LeadExchangeRun | null;
}
