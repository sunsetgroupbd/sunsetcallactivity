import type { MeetingPurpose, OutdoorVisitLog, OutdoorVisitType, WorkflowLeadStatus } from "@/types";

/** Lead categories, in the same order as the Call Activity page. */
export const MEETING_SOURCES: { key: string; label: string }[] = [
  { key: "fb_lead", label: "FB" },
  { key: "fair_lead", label: "Fair" },
  { key: "cold_lead", label: "Cold" },
  { key: "reference", label: "Reference" },
  { key: "personal", label: "Personal" },
  { key: "new_assignment", label: "New Assignment" },
];

export const SOURCE_LABEL: Record<string, string> = Object.fromEntries(
  MEETING_SOURCES.map((s) => [s.key, s.label])
);

export const OPEN_STAGES: { key: WorkflowLeadStatus; label: string; chip: string }[] = [
  { key: "hp", label: "HP", chip: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  { key: "p", label: "P", chip: "bg-blue-50 text-blue-800 border-blue-300" },
  { key: "fup", label: "FUP", chip: "bg-amber-50 text-amber-800 border-amber-300" },
];

export const ALL_STAGES: { key: WorkflowLeadStatus; label: string; chip: string }[] = [
  ...OPEN_STAGES,
  { key: "ni", label: "NI", chip: "bg-rose-50 text-rose-800 border-rose-300" },
  { key: "nr", label: "NR", chip: "bg-slate-100 text-slate-700 border-slate-300" },
];

export const STAGE_CHIP: Record<string, string> = Object.fromEntries(ALL_STAGES.map((s) => [s.key, s.chip]));

type PurposeOption = { key: MeetingPurpose; label: string; hint: string };

/** Indoor, onboarded customer */
export const INDOOR_PURPOSES: PurposeOption[] = [
  { key: "emi", label: "EMI", hint: "Came to pay EMI" },
  { key: "tb", label: "TB", hint: "Token to booking" },
  { key: "new_share", label: "New Share", hint: "Buying a new share" },
];

/** Outdoor, onboarded customer (a not-onboarded customer is always Visit) */
export const OUTDOOR_PURPOSES: PurposeOption[] = [
  { key: "visit", label: "Visit", hint: "Meet the customer" },
  { key: "payment_collection", label: "Payment Collection", hint: "Collect a payment" },
];

export const PURPOSE_LABEL: Record<string, string> = Object.fromEntries(
  [...INDOOR_PURPOSES, ...OUTDOOR_PURPOSES].map((p) => [p.key, p.label])
);

/** Choices for this meeting, and the one picked when nothing is chosen (matches the backend). */
export function purposeRule(visitType: string, onboarded: boolean): { choices: PurposeOption[]; fallback: MeetingPurpose | null } {
  const outdoor = visitType === "client_site" || visitType === "outdoor";
  if (outdoor) return { choices: onboarded ? OUTDOOR_PURPOSES : [OUTDOOR_PURPOSES[0]], fallback: "visit" };
  return { choices: onboarded ? INDOOR_PURPOSES : [], fallback: null };
}

export type DutyType = "team" | "mg" | "fair";

export const TYPE_META: Record<string, { label: string; short: string; tone: string }> = {
  indoor: { label: "Indoor CX", short: "Indoor", tone: "bg-emerald-100 text-emerald-800" },
  client_site: { label: "Outdoor Visit", short: "Outdoor", tone: "bg-blue-100 text-blue-800" },
  outdoor: { label: "Outdoor Visit", short: "Outdoor", tone: "bg-blue-100 text-blue-800" },
  fair: { label: "Fair Duty", short: "Fair", tone: "bg-amber-100 text-amber-800" },
  team: { label: "Team Meeting", short: "Team", tone: "bg-indigo-100 text-indigo-800" },
  mg: { label: "Management (MG)", short: "MG", tone: "bg-purple-100 text-purple-800" },
};

export const isCustomerType = (t: OutdoorVisitType | string) => t === "indoor" || t === "client_site" || t === "outdoor";

// ── Times: "11:30 AM", every 15 minutes, 8 AM to 10 PM ─────────────────────────

export function toMinutes(t?: string | null): number | null {
  const m = t?.trim().toUpperCase().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3] === "PM" && h < 12) h += 12;
  if (m[3] === "AM" && h === 12) h = 0;
  return h * 60 + Number(m[2]);
}

export function fromMinutes(total: number): string {
  const h24 = Math.floor(total / 60) % 24;
  const mm = String(total % 60).padStart(2, "0");
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mm} ${h24 < 12 ? "AM" : "PM"}`;
}

const FIRST = 8 * 60;
const LAST = 22 * 60;
export const TIME_OPTIONS: string[] = Array.from({ length: (LAST - FIRST) / 15 + 1 }, (_, i) => fromMinutes(FIRST + i * 15));

/** Options for a select, keeping an off-grid saved value (e.g. "3:07 PM") selectable. */
export function timeOptionsWith(value?: string | null): string[] {
  const v = toMinutes(value);
  if (v === null || TIME_OPTIONS.some((o) => toMinutes(o) === v)) return TIME_OPTIONS;
  return [...TIME_OPTIONS, fromMinutes(v)].sort((a, b) => (toMinutes(a) ?? 0) - (toMinutes(b) ?? 0));
}

/** The option matching a saved time, so the select shows it. */
export function matchOption(value?: string | null): string {
  const v = toMinutes(value);
  if (v === null) return "";
  return timeOptionsWith(value).find((o) => toMinutes(o) === v) ?? "";
}

/** Now in Dhaka, rounded down to 15 minutes and kept inside the list. Call from handlers/effects only. */
export function dhakaNowOption(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 11);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const rounded = Math.min(LAST - 15, Math.max(FIRST, h * 60 + m - ((h * 60 + m) % 15)));
  return fromMinutes(rounded);
}

export function plusMinutes(t: string, mins: number): string {
  return fromMinutes(Math.min(LAST, (toMinutes(t) ?? FIRST) + mins));
}

export function durationLabel(mins: number): string {
  if (mins <= 0) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

/** "2 clients · 1 guest (+1 extra guest)", or null when nothing was entered. */
export function headcountSummary(log: OutdoorVisitLog): string | null {
  const clients = log.client_count ?? (log.old_client_count ?? 0) + (log.new_client_count ?? 0);
  const guests = log.guest_count ?? 0;
  const xc = log.extra_client_count ?? 0;
  const xg = log.extra_guest_count ?? 0;
  if (!clients && !guests && !xc && !xg) return null;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const parts = [plural(clients, "client")];
  if (guests) parts.push(plural(guests, "guest"));
  const extras = [xc && plural(xc, "extra client"), xg && plural(xg, "extra guest")].filter(Boolean);
  return parts.join(" · ") + (extras.length ? ` (+${extras.join(", ")})` : "");
}
