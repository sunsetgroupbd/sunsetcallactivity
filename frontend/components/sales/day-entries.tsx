"use client";

import { useMemo, useState } from "react";
import { Edit2, History, Phone, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn, formatBDT, formatReadableDate } from "@/lib/utils";
import type { SalesCollectionEntry } from "@/types";
import { EntryEditForm } from "./entry-edit-form";
import { KindChip, PctBadge, isCommit, methodLabel, stepOf } from "./sales-options";

/** The day's entries, one card per customer, edited and deleted in place */
export function DayEntries({
  entries,
  dateLabel,
  canEdit,
  canDelete,
  editingId,
  onEdit,
  onUpdated,
  onDeleted,
  compact,
}: {
  entries: SalesCollectionEntry[];
  dateLabel: string;
  canEdit: boolean;
  canDelete: boolean;
  editingId: number | null;
  onEdit: (id: number | null) => void;
  onUpdated: (entry: SalesCollectionEntry) => void;
  onDeleted: (id: number) => void;
  /** side panel: no edit / delete, fewer details */
  compact?: boolean;
}) {
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, { name: string; phone: string; items: SalesCollectionEntry[] }>();
    for (const e of entries) {
      const key = e.lead_id ? `l${e.lead_id}` : `${e.customer_name ?? ""}|${e.customer_phone ?? ""}`;
      const g = map.get(key) ?? { name: e.customer_name || "Customer not named", phone: e.customer_phone ?? "", items: [] };
      g.items.push(e);
      map.set(key, g);
    }
    return [...map.values()];
  }, [entries]);

  const remove = async (e: SalesCollectionEntry) => {
    setBusy(true);
    setError(null);
    try {
      await api.sales.delete(e.report_id, e.id);
      onDeleted(e.id);
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete.");
    } finally {
      setBusy(false);
    }
  };

  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
        Nothing entered for {dateLabel} yet. Pick a customer to add a sale, TB or EMI.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
      <ul className={cn("grid grid-cols-1 gap-2", !compact && "md:grid-cols-2")}>
        {groups.map((g) => {
          const got = g.items.filter((e) => !isCommit(e.category)).reduce((t, e) => t + e.amount, 0);
          const due = g.items.filter((e) => isCommit(e.category)).reduce((t, e) => t + e.amount, 0);
          return (
            <li key={g.items[0].id} className="min-w-0 rounded-2xl border border-slate-200 bg-white">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-slate-900">{g.name}</div>
                  {g.phone && (
                    <a href={`tel:${g.phone}`} className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-emerald-700">
                      <Phone className="h-3 w-3" />
                      {g.phone}
                    </a>
                  )}
                </div>
                <div className="shrink-0 text-right text-[11px] leading-tight">
                  {got > 0 && <div className="font-bold tabular-nums text-emerald-800">{formatBDT(got)}</div>}
                  {due > 0 && <div className="font-semibold tabular-nums text-amber-700">+{formatBDT(due)} later</div>}
                </div>
              </div>
              <ul className="divide-y divide-slate-100">
                {g.items.map((e) =>
                  editingId === e.id && !compact ? (
                    <li key={e.id} className="p-2">
                      <EntryEditForm
                        entry={e}
                        onCancel={() => onEdit(null)}
                        onSaved={(u) => {
                          onUpdated(u);
                          onEdit(null);
                        }}
                      />
                    </li>
                  ) : (
                    <li key={e.id} className="flex items-center gap-2 px-3 py-2">
                      <KindChip category={e.category} />
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="flex items-center gap-1.5 text-slate-700">
                          <span className={cn("font-semibold", isCommit(e.category) ? "text-amber-800" : "text-emerald-800")}>{stepOf(e.category)}</span>
                          {isCommit(e.category) ? (
                            e.expected_payment_date && <span className="truncate text-slate-500">· {formatReadableDate(e.expected_payment_date)}</span>
                          ) : (
                            methodLabel(e.payment_method) && <span className="truncate text-slate-500">· {methodLabel(e.payment_method)}</span>
                          )}
                          <PctBadge pct={e.commitment_percentage} />
                        </div>
                        {!compact && (e.reference || e.notes || (e.reschedule_count ?? 0) > 0) && (
                          <div className="flex items-center gap-1.5 truncate text-[11px] text-slate-500">
                            {(e.reschedule_count ?? 0) > 0 && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 font-bold text-amber-700">
                                <History className="h-3 w-3" /> moved {e.reschedule_count}x
                              </span>
                            )}
                            <span className="truncate">{[e.reference, e.notes].filter(Boolean).join(" · ")}</span>
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{formatBDT(e.amount)}</span>
                      {!compact && canEdit && (
                        confirmId === e.id ? (
                          <span className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => remove(e)}
                              className="h-8 rounded-lg bg-rose-600 px-2.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
                            >
                              Delete
                            </button>
                            <button type="button" onClick={() => setConfirmId(null)} className="h-8 px-1.5 text-[11px] font-bold text-slate-500 cursor-pointer">
                              No
                            </button>
                          </span>
                        ) : (
                          <span className="flex shrink-0 items-center">
                            <button type="button" onClick={() => onEdit(e.id)} className="p-1.5 text-slate-400 hover:text-slate-800 cursor-pointer" title="Edit">
                              <Edit2 className="h-4 w-4" />
                            </button>
                            {canDelete && (
                              <button type="button" onClick={() => setConfirmId(e.id)} className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer" title="Delete">
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </span>
                        )
                      )}
                    </li>
                  )
                )}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
