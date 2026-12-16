"use client";

import { Minus, Plus } from "lucide-react";

const MAX = 999;

export interface CountRow {
  key: string;
  label: string;
  hint?: string;
}

/** Tap-only counters (− n +), sized for phones. */
export function CountStepper({
  rows,
  values,
  onChange,
  disabled,
}: {
  rows: CountRow[];
  values: Record<string, number>;
  onChange: (key: string, next: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
      {rows.map((r) => {
        const n = values[r.key] ?? 0;
        return (
          <div key={r.key} className="flex items-center gap-2 px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold leading-tight text-slate-900">{r.label}</div>
              {r.hint && <div className="text-[10px] leading-tight text-slate-500">{r.hint}</div>}
            </div>
            <button
              type="button"
              aria-label={`One less ${r.label}`}
              disabled={disabled || n === 0}
              onClick={() => onChange(r.key, Math.max(0, n - 1))}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 active:scale-95 disabled:opacity-35 cursor-pointer"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-7 text-center text-base font-bold tabular-nums text-slate-900">{n}</span>
            <button
              type="button"
              aria-label={`One more ${r.label}`}
              disabled={disabled || n >= MAX}
              onClick={() => onChange(r.key, Math.min(MAX, n + 1))}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white active:scale-95 disabled:opacity-35 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
