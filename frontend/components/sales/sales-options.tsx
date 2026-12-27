import { cn } from "@/lib/utils";
import { PAYMENT_METHODS } from "@/types";

/** How far back an executive may date an entry (admins: any day). Same as the server. */
export const BACKDATE_DAYS = 7;
/** commitments (promises) per kind in one entry */
export const MAX_COMMITS = 3;
export const PERCENTS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

export const fieldCls =
  "h-10 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-50";
export const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600";

export function shiftDay(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

export const money = (v: string) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const isCommit = (category: string) => category.includes("_commit_");

const KINDS: { prefix: string; label: string; cls: string }[] = [
  { prefix: "new_sales", label: "New Sale", cls: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  { prefix: "tb", label: "TB", cls: "border-sky-300 bg-sky-50 text-sky-800" },
  { prefix: "emi", label: "EMI", cls: "border-indigo-300 bg-indigo-50 text-indigo-800" },
];

export function kindOf(category: string) {
  return KINDS.find((k) => category.startsWith(`${k.prefix}_`)) ?? { prefix: "other", label: "Other", cls: "border-slate-300 bg-slate-100 text-slate-700" };
}

/** "Received" or "Promise 2" */
export function stepOf(category: string) {
  const n = category.match(/_commit_payment_(\d)$/)?.[1];
  return n ? `Promise ${n}` : "Received";
}

export const methodLabel = (k?: string | null) =>
  k ? PAYMENT_METHODS.find((m) => m.key === k)?.label.replace(/ \(.*\)$/, "") ?? k : null;

export function KindChip({ category }: { category: string }) {
  const k = kindOf(category);
  return <span className={cn("shrink-0 rounded-full border px-2 py-px text-[10px] font-extrabold", k.cls)}>{k.label}</span>;
}

export function PctBadge({ pct }: { pct?: number | null }) {
  if (!pct) return null;
  const cls =
    pct >= 80 ? "border-emerald-300 bg-emerald-50 text-emerald-800" : pct >= 50 ? "border-amber-300 bg-amber-50 text-amber-800" : "border-sky-300 bg-sky-50 text-sky-800";
  return (
    <span className={cn("shrink-0 rounded border px-1.5 py-px font-mono text-[10px] font-extrabold", cls)} title="How sure the customer is">
      {pct}%
    </span>
  );
}

export function PercentSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(fieldCls, "min-w-0 px-2 text-xs", className)} title="How sure the customer is">
      <option value="">Sure %</option>
      {PERCENTS.map((p) => (
        <option key={p} value={p}>
          {p}% sure
        </option>
      ))}
    </select>
  );
}
