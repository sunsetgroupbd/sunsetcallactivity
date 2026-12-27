"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { cn, formatReadableDate } from "@/lib/utils";
import { PAYMENT_METHODS, type CommitmentItem, type SalesCollectionEntry } from "@/types";
import { PercentSelect, fieldCls, isCommit, labelCls, money } from "./sales-options";

/** Edit one entry in place (amount, method or promised date, sure %, reference, note) */
export function EntryEditForm({
  entry,
  onSaved,
  onCancel,
}: {
  entry: SalesCollectionEntry | CommitmentItem;
  onSaved: (updated: SalesCollectionEntry) => void;
  onCancel: () => void;
}) {
  const commit = isCommit(entry.category);
  const typed = !("lead_id" in entry && entry.lead_id);
  const [amount, setAmount] = useState(String(entry.amount));
  const [name, setName] = useState(entry.customer_name ?? "");
  const [phone, setPhone] = useState(entry.customer_phone ?? "");
  const [method, setMethod] = useState(entry.payment_method || "cash");
  const [date, setDate] = useState(entry.expected_payment_date ?? "");
  const [reason, setReason] = useState("");
  const [pct, setPct] = useState(entry.commitment_percentage ? String(entry.commitment_percentage) : "");
  const [reference, setReference] = useState(entry.reference ?? "");
  const [notes, setNotes] = useState(entry.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const moved = commit && !!entry.expected_payment_date && !!date && date !== entry.expected_payment_date;

  const save = async () => {
    if (!money(amount)) return setError("Enter an amount above 0.");
    if (moved && !reason.trim()) return setError("Write why the date moved.");
    setSaving(true);
    setError(null);
    try {
      const updated = await api.sales.update(entry.report_id, entry.id, {
        amount: money(amount),
        ...(typed ? { customer_name: name.trim() || null, customer_phone: phone.trim() || null } : {}),
        payment_method: commit ? null : method,
        expected_payment_date: commit ? date || null : null,
        commitment_percentage: commit && pct ? Number(pct) : null,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
        ...(moved ? { reschedule_reason: reason.trim() } : {}),
      });
      onSaved(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-emerald-300 bg-emerald-50/40 p-3">
      {typed && (
        <div className="grid grid-cols-2 gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer name" className={fieldCls} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" inputMode="tel" className={fieldCls} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="block min-w-0">
          <span className={labelCls}>Amount</span>
          <input type="number" inputMode="decimal" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(fieldCls, "min-w-0 tabular-nums")} />
        </label>
        {commit ? (
          <label className="block min-w-0">
            <span className={labelCls}>Will pay on</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(fieldCls, "min-w-0")} />
          </label>
        ) : (
          <label className="block min-w-0">
            <span className={labelCls}>Paid by</span>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className={fieldCls}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {moved && (
        <label className="block">
          <span className={cn(labelCls, "text-rose-700")}>
            Why moved from {formatReadableDate(entry.expected_payment_date!)}?
          </span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. cheque not cleared, customer away" className={cn(fieldCls, "border-rose-300")} />
        </label>
      )}
      <div className={cn("grid gap-2", commit ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
        {commit && <PercentSelect value={pct} onChange={setPct} />}
        <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Reference" className={cn(fieldCls, "min-w-0")} />
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note" className={cn(fieldCls, "min-w-0")} />
      </div>
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={saving} className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 cursor-pointer">
          Cancel
        </button>
        <button type="button" onClick={save} disabled={saving} className="h-9 rounded-xl bg-emerald-700 px-5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
