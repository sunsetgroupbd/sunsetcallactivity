"use client";

/**
 * Small building blocks shared by the Meetings and Sales pages, so both look the same:
 * a stat tile (icon, label, value, note), a target progress bar, the tab bar and an empty state.
 */
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type Tone = "emerald" | "amber" | "indigo" | "sky" | "slate";

const ICON_TONE: Record<Tone, string> = {
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  amber: "bg-amber-50 text-amber-700 ring-amber-100",
  indigo: "bg-indigo-50 text-indigo-700 ring-indigo-100",
  sky: "bg-sky-50 text-sky-700 ring-sky-100",
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
};

export function StatTile({
  icon: Icon,
  label,
  value,
  note,
  tone = "slate",
  loading = false,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: Tone;
  loading?: boolean;
  /** e.g. a <TargetBar /> under the value */
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
      <div className="flex items-center gap-2">
        <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1", ICON_TONE[tone])}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 truncate text-xs font-semibold text-slate-500">{label}</span>
      </div>
      <div className="mt-2 truncate text-lg font-bold tabular-nums text-slate-900 sm:text-xl">
        {loading ? <span className="inline-block h-6 w-20 animate-pulse rounded bg-slate-100 align-middle" /> : value}
      </div>
      {note && <div className="mt-0.5 truncate text-xs text-slate-500">{note}</div>}
      {children}
    </div>
  );
}

/** Progress toward a target; hidden when there is no target. */
export function TargetBar({ done, target, format }: { done: number; target: number | null | undefined; format: (n: number) => string }) {
  if (!target || target <= 0) return null;
  const pct = Math.round((done / target) * 100);
  const reached = done >= target;
  return (
    <div className="mt-2">
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div
          className={cn("h-full rounded-full transition-[width] duration-500", reached ? "bg-emerald-600" : pct >= 50 ? "bg-emerald-500" : "bg-amber-500")}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className={cn("font-semibold", reached ? "text-emerald-700" : "text-slate-600")}>{reached ? "Target reached" : `${pct}%`}</span>
        <span className="truncate">of {format(target)}</span>
      </div>
    </div>
  );
}

export type TabItem<K extends string> = { key: K; label: string; short: string; icon: LucideIcon; count?: number };

/** One tab style for both pages: 4 equal tabs on a phone, a row on a computer. */
export function PageTabs<K extends string>({ tabs, value, onChange }: { tabs: TabItem<K>[]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs sm:flex sm:items-center">
      {tabs.map((t) => {
        const Icon = t.icon;
        const on = value === t.key;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onChange(t.key)}
            aria-pressed={on}
            className={cn(
              "flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-xs font-semibold transition-colors cursor-pointer sm:flex-1 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
              on ? "bg-emerald-700 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
            {!!t.count && (
              <span
                className={cn(
                  "hidden rounded-full px-1.5 text-[11px] font-bold tabular-nums sm:inline",
                  on ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                )}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Icon className="h-5 w-5" />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-800">{title}</p>
      {text && <p className="mt-1 max-w-sm text-xs text-slate-500">{text}</p>}
    </div>
  );
}

/** "Draft" / "Submitted" chip, same on both pages. */
export function DayStatus({ locked, note }: { locked: boolean; note?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
        locked ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", locked ? "bg-emerald-600" : "bg-amber-500")} />
      {locked ? note || "Submitted" : "Draft"}
    </span>
  );
}

export const dateInputCls =
  "h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20";
