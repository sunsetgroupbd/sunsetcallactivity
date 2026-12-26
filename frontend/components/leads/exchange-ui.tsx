import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ExchangeKind, LeadExchangeRow } from "@/types/lead-exchange";

export const exchangeTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

const KIND: Record<ExchangeKind, { label: string; cls: string }> = {
  team: { label: "Team", cls: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  company: { label: "Company", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  ni: { label: "NI 30 days", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  junk: { label: "Junk · auto", cls: "bg-slate-100 text-slate-700 ring-slate-300" },
  junk_admin: { label: "Junk · admin", cls: "bg-slate-100 text-slate-700 ring-slate-300" },
};

export function ExchangeTile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="truncate text-[10px] font-semibold uppercase text-slate-500">{label}</div>
      <div className="text-lg font-bold tabular-nums text-slate-900">{value}</div>
      {hint && <div className="truncate text-[10px] text-slate-400">{hint}</div>}
    </div>
  );
}

/** Lead moves: time, lead, from → to, kind */
export function ExchangeMoves({ rows, empty = "Nothing moved yet." }: { rows: LeadExchangeRow[]; empty?: string }) {
  if (rows.length === 0) return <p className="text-xs text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 text-xs">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
          <span className="w-24 shrink-0 text-[11px] text-slate-500">{r.at ? exchangeTimeFmt.format(new Date(r.at)) : ""}</span>
          <span className="min-w-0 truncate font-semibold text-slate-900">{r.lead_name || r.lead_phone}</span>
          <span className="flex min-w-0 items-center gap-1 text-slate-600">
            {r.from_name || "—"} <ArrowRight className="h-3 w-3 shrink-0" /> {r.to_name || "—"}
          </span>
          <span className={cn("ml-auto rounded-full px-2 py-px text-[10px] font-bold ring-1", KIND[r.kind]?.cls)}>
            {KIND[r.kind]?.label ?? r.kind}
          </span>
        </li>
      ))}
    </ul>
  );
}
