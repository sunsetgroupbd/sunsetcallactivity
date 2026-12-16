"use client";

import { Minus, Plus } from "lucide-react";
import type { OutdoorVisitLog } from "@/types";

/** Indoor CX headcount: old clients (EMI), new clients (TB / booking), guests with them. */
export interface VisitorCounts {
  old: number;
  new: number;
  guest: number;
}

export const EMPTY_VISITOR_COUNTS: VisitorCounts = { old: 0, new: 0, guest: 0 };

const MAX = 999;

const ROWS: { key: keyof VisitorCounts; label: string; hint: string }[] = [
  { key: "old", label: "Old client", hint: "EMI" },
  { key: "new", label: "New client", hint: "TB / Booking" },
  { key: "guest", label: "Guest", hint: "Came with them" },
];

type CountFields = Pick<OutdoorVisitLog, "old_client_count" | "new_client_count" | "guest_count">;

export function hasVisitorCounts(log: CountFields) {
  return log.old_client_count != null || log.new_client_count != null || log.guest_count != null;
}

export function countsFromLog(log: CountFields): VisitorCounts {
  return { old: log.old_client_count ?? 0, new: log.new_client_count ?? 0, guest: log.guest_count ?? 0 };
}

/** API payload; all zero means nothing was entered. */
export function visitorCountsPayload(c: VisitorCounts) {
  if (c.old === 0 && c.new === 0 && c.guest === 0) return {};
  return { old_client_count: c.old, new_client_count: c.new, guest_count: c.guest };
}

/** "3 clients (1 old · 2 new) · 2 guests", or null when nothing was entered. */
export function visitorSummary(log: CountFields) {
  if (!hasVisitorCounts(log)) return null;
  const { old, new: fresh, guest } = countsFromLog(log);
  const clients = old + fresh;
  const parts = [`${clients} client${clients === 1 ? "" : "s"} (${old} old · ${fresh} new)`];
  if (guest) parts.push(`${guest} guest${guest === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** Tap-only counters (− n +), sized for phones. */
export function VisitorCounter({
  label,
  value,
  onChange,
  disabled,
}: {
  label?: string;
  value: VisitorCounts;
  onChange: (next: VisitorCounts) => void;
  disabled?: boolean;
}) {
  const clients = value.old + value.new;
  const set = (key: keyof VisitorCounts, n: number) =>
    onChange({ ...value, [key]: Math.max(0, Math.min(MAX, n)) });

  return (
    <div>
      {(label || clients > 0 || value.guest > 0) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          {label ? <span className="text-xs font-bold uppercase tracking-wider text-slate-700">{label}</span> : <span />}
          <span className="text-[11px] font-semibold text-emerald-800">
            {clients} client{clients === 1 ? "" : "s"} · {value.guest} guest{value.guest === 1 ? "" : "s"}
          </span>
        </div>
      )}
      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {ROWS.map((r) => {
          const n = value[r.key];
          return (
            <div key={r.key} className="flex items-center gap-2 px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold leading-tight text-slate-900">{r.label}</div>
                <div className="text-[10px] leading-tight text-slate-500">{r.hint}</div>
              </div>
              <button
                type="button"
                aria-label={`One less ${r.label}`}
                disabled={disabled || n === 0}
                onClick={() => set(r.key, n - 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 active:scale-95 disabled:opacity-35 cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-7 text-center text-base font-bold tabular-nums text-slate-900">{n}</span>
              <button
                type="button"
                aria-label={`One more ${r.label}`}
                disabled={disabled || n >= MAX}
                onClick={() => set(r.key, n + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white active:scale-95 disabled:opacity-35 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
