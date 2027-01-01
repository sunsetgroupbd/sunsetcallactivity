"use client";

import { Briefcase, Building, CalendarClock, ChevronRight, MapPin, Tent, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OutdoorVisitLog } from "@/types";
import { PURPOSE_LABEL, TYPE_META, durationLabel, headcountSummary, toMinutes, type DutyType } from "./meeting-options";

const ICONS: Record<string, typeof Building> = {
  indoor: Building,
  client_site: MapPin,
  outdoor: MapPin,
  fair: Tent,
  team: Users,
  mg: Briefcase,
};

/** The day's meetings in time order; tap one to edit it. */
export function DayMeetings({
  logs,
  dateLabel,
  onOpen,
}: {
  logs: OutdoorVisitLog[];
  dateLabel: string;
  onOpen: (log: OutdoorVisitLog) => void;
}) {
  const sorted = [...logs].sort(
    (a, b) => (toMinutes(a.departure_time) ?? 9999) - (toMinutes(b.departure_time) ?? 9999)
  );
  const active = logs.filter((l) => l.status !== "cancelled");
  const minutes = active.reduce((t, l) => t + (l.duration_minutes || 0), 0);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white">
      <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
          <CalendarClock className="h-4 w-4 text-emerald-600" />
          Meetings · {dateLabel}
        </span>
        <span className="text-[11px] font-semibold text-slate-500">
          {active.length} · {durationLabel(minutes)}
        </span>
      </header>
      {sorted.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-slate-500">
          No meetings yet. Pick a customer below and tap Indoor or Outdoor.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {sorted.map((log) => {
            const meta = TYPE_META[log.visit_type] ?? TYPE_META.indoor;
            const Icon = ICONS[log.visit_type] ?? Building;
            const heads = log.visit_type === "indoor" ? headcountSummary(log) : null;
            const cancelled = log.status === "cancelled";
            return (
              <li key={log.id}>
                <button
                  type="button"
                  onClick={() => onOpen(log)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer",
                    cancelled && "opacity-60"
                  )}
                >
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", meta.tone)}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={cn("truncate text-sm font-bold text-slate-900", cancelled && "line-through")}>
                        {log.lead_name || log.title || meta.label}
                      </span>
                      <span className={cn("shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold", meta.tone)}>
                        {meta.short}
                      </span>
                      {log.purpose && (
                        <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-px text-[10px] font-bold text-indigo-800">
                          {PURPOSE_LABEL[log.purpose]}
                        </span>
                      )}
                      {cancelled && (
                        <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-px text-[10px] font-bold text-rose-700">
                          Cancelled
                        </span>
                      )}
                      {log.status === "in_progress" && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-bold text-amber-800">
                          No end time
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {log.departure_time ?? "—"}
                      {log.return_time ? ` – ${log.return_time}` : ""}
                      {log.duration_minutes ? ` · ${durationLabel(log.duration_minutes)}` : ""}
                      {heads ? ` · ${heads}` : ""}
                      {cancelled && log.cancel_reason ? ` · ${log.cancel_reason}` : ""}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// white card, coloured icon: same look as the stat tiles above; the colour tells the duty apart
const DUTIES: { key: DutyType; label: string; hint: string; icon: typeof Users; iconCls: string; hover: string }[] = [
  { key: "team", label: "Team Meeting", hint: "Internal sync / briefing", icon: Users, iconCls: "bg-indigo-50 text-indigo-700 ring-indigo-100", hover: "hover:border-indigo-300 active:border-indigo-400" },
  { key: "mg", label: "Management (MG)", hint: "With HOD / management", icon: Briefcase, iconCls: "bg-purple-50 text-purple-700 ring-purple-100", hover: "hover:border-purple-300 active:border-purple-400" },
  { key: "fair", label: "Fair Duty", hint: "Housing fair / stall", icon: Tent, iconCls: "bg-amber-50 text-amber-700 ring-amber-100", hover: "hover:border-amber-300 active:border-amber-400" },
];

/** Big buttons for meetings without a customer. */
export function OtherDuty({ disabled, onPick }: { disabled?: boolean; onPick: (t: DutyType) => void }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {DUTIES.map((d) => {
        const Icon = d.icon;
        return (
          <button
            key={d.key}
            type="button"
            disabled={disabled}
            onClick={() => onPick(d.key)}
            className={cn(
              "group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition-colors hover:shadow-sm active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
              d.hover
            )}
          >
            <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1", d.iconCls)}>
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-900">{d.label}</span>
              <span className="block text-xs text-slate-500">{d.hint}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-colors group-hover:text-slate-500" />
          </button>
        );
      })}
    </div>
  );
}
