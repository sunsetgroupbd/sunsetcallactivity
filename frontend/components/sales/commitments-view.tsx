"use client";

import { useMemo, useState } from "react";
import { ArrowRight, CalendarClock, History, Phone, RefreshCw, Search } from "lucide-react";
import { cn, formatBDT, formatReadableDate } from "@/lib/utils";
import type { CommitmentItem, CommitmentPipelineResponse, SalesCollectionEntry } from "@/types";
import { EntryEditForm } from "./entry-edit-form";
import { KindChip, PctBadge, stepOf } from "./sales-options";

export type CommitFilter = "all" | "due_today" | "overdue" | "upcoming" | "rescheduled";

const FILTERS: { key: CommitFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "due_today", label: "Due today" },
  { key: "overdue", label: "Overdue" },
  { key: "upcoming", label: "Upcoming" },
  { key: "rescheduled", label: "Date moved" },
];

const STATUS: Record<CommitmentItem["status"], { label: string; cls: string }> = {
  due_today: { label: "Due today", cls: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  overdue: { label: "Overdue", cls: "border-rose-300 bg-rose-50 text-rose-700" },
  upcoming: { label: "Upcoming", cls: "border-sky-300 bg-sky-50 text-sky-800" },
  no_date: { label: "No date", cls: "border-slate-300 bg-slate-100 text-slate-600" },
};

const matches = (i: CommitmentItem, f: CommitFilter) => (f === "all" ? true : f === "rescheduled" ? i.reschedule_count > 0 : i.status === f);

/** Money customers promised, by due date, with the date moves kept on each */
export function CommitmentsView({
  data,
  loading,
  filter,
  onFilter,
  search,
  onSearch,
  showEmployee,
  canEdit,
  editingId,
  onEdit,
  onUpdated,
}: {
  data: CommitmentPipelineResponse | null;
  loading: boolean;
  filter: CommitFilter;
  onFilter: (f: CommitFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  showEmployee: boolean;
  canEdit: boolean;
  editingId: number | null;
  onEdit: (id: number | null) => void;
  onUpdated: (entry: SalesCollectionEntry) => void;
}) {
  const [openLog, setOpenLog] = useState<number | null>(null);
  const items = useMemo(() => data?.items ?? [], [data]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) =>
        matches(i, filter) &&
        (!q || [i.customer_name, i.customer_phone, i.employee_name, i.reference].some((v) => v?.toLowerCase().includes(q)))
    );
  }, [items, filter, search]);

  const risky = items.filter((i) => i.reschedule_count >= 2).length;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          { label: "Promised", value: formatBDT(data?.total_promised_amount ?? 0), cls: "text-amber-800" },
          { label: "Promises", value: data?.total_commitments ?? 0, cls: "text-slate-900" },
          { label: "Date moved", value: data?.rescheduled_count ?? 0, cls: "text-slate-900" },
          { label: "Moved 2+ times", value: risky, cls: risky ? "text-rose-700" : "text-slate-900" },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-slate-200 bg-white px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{k.label}</div>
            <div className={cn("text-lg font-extrabold tabular-nums", k.cls)}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
          {FILTERS.map((f) => {
            const on = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => onFilter(f.key)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold cursor-pointer",
                  on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-200 bg-white text-slate-700"
                )}
              >
                {f.label}
                <span className={cn("rounded-full px-1.5 text-[10px]", on ? "bg-white/20" : "bg-slate-100 text-slate-600")}>
                  {items.filter((i) => matches(i, f.key)).length}
                </span>
              </button>
            );
          })}
        </div>
        <div className="relative flex-1 sm:max-w-xs sm:ml-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={showEmployee ? "Search customer, phone, employee" : "Search customer or phone"}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <RefreshCw className="h-4 w-4 animate-spin" /> Loading promises…
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">No promises here.</div>
      ) : (
        <ul className={cn("grid grid-cols-1 gap-2 md:grid-cols-2", loading && "opacity-60")}>
          {shown.map((i) => {
            const st = STATUS[i.status];
            return (
              <li key={i.id} id={`commit-${i.id}`} className={cn("min-w-0 rounded-2xl border bg-white p-3", i.status === "overdue" ? "border-rose-200" : "border-slate-200")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-slate-900">{i.customer_name || "Customer not named"}</div>
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      {i.customer_phone && (
                        <a href={`tel:${i.customer_phone}`} className="inline-flex items-center gap-1 hover:text-emerald-700">
                          <Phone className="h-3 w-3" />
                          {i.customer_phone}
                        </a>
                      )}
                      {showEmployee && i.employee_name && <span>{i.employee_name}</span>}
                    </div>
                  </div>
                  <span className={cn("shrink-0 rounded-full border px-2 py-px text-[10px] font-bold", st.cls)}>{st.label}</span>
                </div>

                <div className="mt-2 flex items-center gap-2 rounded-xl bg-amber-50/60 px-2.5 py-2">
                  <KindChip category={i.category} />
                  <span className="text-[11px] font-semibold text-slate-600">{stepOf(i.category)}</span>
                  <PctBadge pct={i.commitment_percentage} />
                  <span className="ml-auto text-right">
                    <span className="block text-sm font-extrabold tabular-nums text-slate-900">{formatBDT(i.amount)}</span>
                    <span className="flex items-center justify-end gap-1 text-[11px] font-semibold text-amber-800">
                      <CalendarClock className="h-3 w-3" />
                      {i.expected_payment_date ? formatReadableDate(i.expected_payment_date) : "No date"}
                    </span>
                  </span>
                </div>
                {(i.reference || i.notes) && <p className="mt-1.5 truncate text-[11px] text-slate-500">{[i.reference, i.notes].filter(Boolean).join(" · ")}</p>}

                {editingId === i.id ? (
                  <div className="mt-2">
                    <EntryEditForm
                      entry={i}
                      onCancel={() => onEdit(null)}
                      onSaved={(u) => {
                        onUpdated(u);
                        onEdit(null);
                      }}
                    />
                  </div>
                ) : (
                  <div className="mt-2 flex items-center gap-2">
                    {i.reschedule_count > 0 ? (
                      <button
                        type="button"
                        onClick={() => setOpenLog(openLog === i.id ? null : i.id)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold cursor-pointer",
                          i.reschedule_count >= 2 ? "border-rose-300 bg-rose-50 text-rose-700" : "border-amber-300 bg-amber-50 text-amber-800"
                        )}
                      >
                        <History className="h-3 w-3" /> Moved {i.reschedule_count}x
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-emerald-700">On the first date</span>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => onEdit(i.id)}
                        className="ml-auto h-8 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-[11px] font-bold text-emerald-800 cursor-pointer"
                      >
                        {i.expected_payment_date ? "Change date" : "Set date"}
                      </button>
                    )}
                  </div>
                )}

                {openLog === i.id && (i.reschedule_history?.length ?? 0) > 0 && (
                  <ol className="mt-2 space-y-1.5 border-l-2 border-amber-200 pl-3">
                    {i.reschedule_history!.map((h, n) => (
                      <li key={n} className="text-[11px]">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <span className="text-rose-600 line-through">{h.old_date ? formatReadableDate(h.old_date) : "Start"}</span>
                          <ArrowRight className="h-3 w-3 text-slate-400" />
                          <span className="text-emerald-700">{h.new_date ? formatReadableDate(h.new_date) : "—"}</span>
                          <span className="ml-auto font-normal text-slate-400">{h.changed_at?.slice(0, 10)}</span>
                        </div>
                        {h.reason && <div className="text-slate-600">{h.reason}</div>}
                        {h.changed_by && <div className="text-slate-400">by {h.changed_by}</div>}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
