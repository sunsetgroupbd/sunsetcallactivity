"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BadgeCheck, Phone, Plus, Trash2, UserPlus, X } from "lucide-react";
import { SOURCE_LABEL, STAGE_CHIP } from "@/components/meetings/meeting-options";
import { api, ApiError } from "@/lib/api";
import { cn, formatBDT, formatReadableDate, getDhakaToday } from "@/lib/utils";
import {
  PAYMENT_METHODS,
  type LeadPaymentItem,
  type MeetingCustomer,
  type QuickEntryLine,
  type QuickEntryResult,
  type SalesCollectionCategory,
} from "@/types";
import {
  BACKDATE_DAYS,
  KindChip,
  MAX_COMMITS,
  PercentSelect,
  fieldCls,
  isCommit,
  labelCls,
  money,
  shiftDay,
  stepOf,
} from "./sales-options";

/** A picked lead, or a customer typed in (not in the system) */
export interface SaleCustomer {
  lead?: MeetingCustomer;
  name: string;
  phone: string;
}

type Mode = "emi" | "sale";
type Kind = "new_sales" | "tb" | "emi";

interface Commit {
  key: number;
  kind: Kind;
  amount: string;
  date: string;
  pct: string;
}

const KIND_LABEL: Record<Kind, string> = { new_sales: "New Sale", tb: "TB", emi: "EMI" };

function Amount({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className={labelCls}>{label}</span>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">৳</span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0"
          className={cn(fieldCls, "pl-7 font-semibold tabular-nums")}
        />
      </div>
      {hint && <span className="mt-0.5 block text-[10px] text-slate-500">{hint}</span>}
    </label>
  );
}

/**
 * The money for one customer, shown on the page (no popup): EMI for an onboarded
 * customer, New Sale / TB for the rest. Saved into the report of the chosen date.
 * A New Sale offers to onboard the customer; it never happens on its own.
 */
export function SaleEntryForm({
  customer,
  onCustomerChange,
  employeeId,
  defaultDate,
  isSupervisor,
  onSaved,
  onClose,
  onOnboarded,
}: {
  customer: SaleCustomer;
  onCustomerChange: (c: SaleCustomer) => void;
  /** admin / sub admin: the executive picked on the page */
  employeeId?: number;
  defaultDate: string;
  isSupervisor: boolean;
  onSaved: (result: QuickEntryResult) => void;
  onClose: () => void;
  onOnboarded: () => void;
}) {
  const today = getDhakaToday();
  const minDate = isSupervisor ? undefined : shiftDay(today, -BACKDATE_DAYS);
  const lead = customer.lead;

  const [manualMode, setManualMode] = useState<Mode>("sale");
  const [date, setDate] = useState(defaultDate > today ? today : defaultDate);
  const [method, setMethod] = useState("cash");
  const [saleAmt, setSaleAmt] = useState("");
  const [tbAmt, setTbAmt] = useState("");
  const [emiAmt, setEmiAmt] = useState("");
  const [commits, setCommits] = useState<Commit[]>([]);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [history, setHistory] = useState<LeadPaymentItem[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<QuickEntryResult | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [onboardMsg, setOnboardMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const mode: Mode = lead ? (lead.is_onboarded ? "emi" : "sale") : manualMode;

  // the customer's latest payments (helps with EMI)
  useEffect(() => {
    const id = lead?.id;
    setHistory(null);
    if (!id) return;
    let off = false;
    api.sales
      .leadPayments(id)
      .then((r) => !off && setHistory(r.entries))
      .catch(() => !off && setHistory([]));
    return () => {
      off = true;
    };
  }, [lead?.id]);

  const commitKinds: Kind[] = mode === "emi" ? ["emi"] : ["new_sales", "tb"];
  const freeKind = commitKinds.find((k) => commits.filter((c) => c.kind === k).length < MAX_COMMITS);
  const addCommit = () => freeKind && setCommits((cs) => [...cs, { key: Date.now(), kind: freeKind, amount: "", date: "", pct: "" }]);
  const setCommit = (key: number, patch: Partial<Commit>) => setCommits((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const lines = useMemo<QuickEntryLine[]>(() => {
    const out: QuickEntryLine[] = [];
    const received = (category: SalesCollectionCategory, v: string) => {
      if (money(v)) out.push({ category, amount: money(v), payment_method: method });
    };
    if (mode === "emi") received("emi_collection", emiAmt);
    else {
      received("new_sales_collection", saleAmt);
      received("tb_collection", tbAmt);
    }
    const seq: Partial<Record<Kind, number>> = {};
    for (const c of commits) {
      if (!money(c.amount)) continue;
      seq[c.kind] = (seq[c.kind] ?? 0) + 1;
      out.push({
        category: `${c.kind}_commit_payment_${seq[c.kind]}` as SalesCollectionCategory,
        amount: money(c.amount),
        expected_payment_date: c.date || null,
        commitment_percentage: c.pct ? Number(c.pct) : null,
      });
    }
    return out;
  }, [mode, emiAmt, saleAmt, tbAmt, commits, method]);

  const received = lines.filter((l) => !isCommit(l.category)).reduce((t, l) => t + l.amount, 0);
  const promised = lines.filter((l) => isCommit(l.category)).reduce((t, l) => t + l.amount, 0);

  const save = async () => {
    if (!lead && !customer.name.trim() && !customer.phone.trim()) return setError("Type the customer's name or phone.");
    if (lines.length === 0) return setError("Enter at least one amount.");
    const missing = commits.find((c) => money(c.amount) && !c.date);
    if (missing) return setError(`Pick the date for the ${KIND_LABEL[missing.kind]} promise.`);
    setSaving(true);
    setError(null);
    try {
      const res = await api.sales.quick({
        entry_date: date,
        employee_id: isSupervisor ? employeeId : undefined,
        lead_id: lead?.id,
        customer_name: lead ? undefined : customer.name.trim() || undefined,
        customer_phone: lead ? undefined : customer.phone.trim() || undefined,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        lines,
      });
      onSaved(res);
      if (res.suggest_onboard && lead) setSaved(res);
      else onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const onboardNow = async () => {
    if (!lead) return;
    setOnboarding(true);
    setOnboardMsg(null);
    try {
      const res = await api.leadWorkflow.onboardLead(lead.id);
      setOnboardMsg({ ok: true, text: res.message || "Customer onboarded." });
      onOnboarded();
      window.setTimeout(onClose, 1200);
    } catch (err) {
      setOnboardMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not onboard. Try again from the Call page." });
    } finally {
      setOnboarding(false);
    }
  };

  const shell = "rounded-2xl border border-slate-200 bg-white shadow-sm";

  // ── Saved a New Sale: offer to onboard (never automatic) ──────────────────────
  if (saved && lead) {
    return (
      <section className={cn(shell, "space-y-3 p-4")}>
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
          <div className="text-sm text-emerald-900">
            Sale saved to the report of <b>{formatReadableDate(saved.report_date)}</b>.
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserPlus className="h-4 w-4 text-indigo-700" /> Onboard {lead.name || lead.phone} now?
        </div>
        <p className="text-xs text-slate-600">
          Onboarding is permanent and sends the customer to the web app. You can also do it later from the Call page.
        </p>
        {onboardMsg && (
          <p className={cn("rounded-lg px-3 py-2 text-xs font-semibold", onboardMsg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
            {onboardMsg.text}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={onboarding}
            className="h-10 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 disabled:opacity-50 cursor-pointer"
          >
            Later
          </button>
          <button
            type="button"
            onClick={onboardNow}
            disabled={onboarding || onboardMsg?.ok}
            className="h-10 rounded-xl bg-indigo-700 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            {onboarding ? "Onboarding…" : "Onboard now"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={shell}>
      {/* Customer */}
      <header className="flex items-start gap-2 border-b border-slate-100 p-3.5">
        <button type="button" onClick={onClose} className="mt-0.5 shrink-0 text-slate-500 lg:hidden cursor-pointer" title="Back to customers">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{mode === "emi" ? "EMI collection" : "New Sale / TB"}</div>
          {lead ? (
            <>
              <div className="flex items-center gap-2">
                <span className="truncate text-base font-bold text-slate-900">{lead.name}</span>
                {lead.is_onboarded ? (
                  <span className="shrink-0 rounded-full border border-indigo-300 bg-indigo-50 px-2 py-px text-[10px] font-bold text-indigo-800">Onboarded</span>
                ) : (
                  <span className={cn("shrink-0 rounded-full border px-2 py-px text-[10px] font-bold uppercase", STAGE_CHIP[lead.status] ?? "border-slate-300 bg-slate-100 text-slate-700")}>
                    {lead.status}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1 hover:text-emerald-700">
                  <Phone className="h-3 w-3" />
                  {lead.phone}
                </a>
                {lead.source && <span>{SOURCE_LABEL[lead.source] ?? lead.source}</span>}
              </div>
            </>
          ) : (
            <div className="text-base font-bold text-slate-900">Customer not in the system</div>
          )}
        </div>
        <button type="button" onClick={onClose} className="hidden shrink-0 text-slate-400 hover:text-slate-700 lg:block cursor-pointer" title="Close">
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="space-y-4 p-3.5">
        {!lead && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <input value={customer.name} onChange={(e) => onCustomerChange({ ...customer, name: e.target.value })} placeholder="Name" className={fieldCls} />
              <input
                value={customer.phone}
                onChange={(e) => onCustomerChange({ ...customer, phone: e.target.value })}
                placeholder="Phone"
                inputMode="tel"
                className={fieldCls}
              />
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              {(["sale", "emi"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setManualMode(m);
                    setCommits([]);
                  }}
                  className={cn("h-8 rounded-lg text-xs font-bold cursor-pointer", manualMode === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}
                >
                  {m === "sale" ? "New Sale / TB" : "EMI"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Date and payment method */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className={labelCls}>Money came on</span>
            <input type="date" value={date} min={minDate} max={today} onChange={(e) => setDate(e.target.value)} className={fieldCls} />
          </label>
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
        </div>
        <p className="-mt-2.5 text-[10px] text-slate-500">
          Goes into that day&apos;s report{isSupervisor ? "" : `, up to ${BACKDATE_DAYS} days back`}.
        </p>

        {/* Money received */}
        {mode === "emi" ? (
          <Amount label="EMI received" value={emiAmt} onChange={setEmiAmt} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Amount label="New Sale received" value={saleAmt} onChange={setSaleAmt} />
            <Amount label="TB received" hint="Token to booking" value={tbAmt} onChange={setTbAmt} />
          </div>
        )}

        {/* Promises */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className={cn(labelCls, "mb-0")}>Will pay later</span>
            {freeKind && (
              <button type="button" onClick={addCommit} className="flex items-center gap-1 text-xs font-bold text-emerald-700 cursor-pointer">
                <Plus className="h-3.5 w-3.5" /> Add promise
              </button>
            )}
          </div>
          {commits.length === 0 ? (
            <p className="text-[11px] text-slate-500">{mode === "emi" ? "The next EMI promise, if any." : "Money still to come for the sale or TB, with the date."}</p>
          ) : (
            commits.map((c) => (
              /* one grid: kind | amount | remove, then date | sure % (columns can shrink, nothing spills out) */
              <div key={c.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/50 p-2">
                {commitKinds.length > 1 ? (
                  <select value={c.kind} onChange={(e) => setCommit(c.key, { kind: e.target.value as Kind })} className={cn(fieldCls, "min-w-0 px-2 text-xs font-bold")}>
                    {commitKinds.map((k) => (
                      <option key={k} value={k} disabled={k !== c.kind && commits.filter((x) => x.kind === k).length >= MAX_COMMITS}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="px-1 text-xs font-bold text-slate-700">EMI promise</span>
                )}
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  value={c.amount}
                  onChange={(e) => setCommit(c.key, { amount: e.target.value })}
                  placeholder="৳ amount"
                  className={cn(fieldCls, "min-w-0 px-2 tabular-nums")}
                />
                <button
                  type="button"
                  onClick={() => setCommits((cs) => cs.filter((x) => x.key !== c.key))}
                  className="flex h-10 w-8 items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Remove"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <input
                  type="date"
                  value={c.date}
                  min={date}
                  onChange={(e) => setCommit(c.key, { date: e.target.value })}
                  aria-label="Will pay on"
                  className={cn(fieldCls, "min-w-0 px-2 text-xs")}
                />
                <PercentSelect value={c.pct} onChange={(pct) => setCommit(c.key, { pct })} />
              </div>
            ))
          )}
        </div>

        {/* Reference and note */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className={labelCls}>Reference</span>
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt / TrxID" className={fieldCls} />
          </label>
          <label className="block min-w-0">
            <span className={labelCls}>Note</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" className={fieldCls} />
          </label>
        </div>

        {/* The customer's latest payments */}
        {lead && history && history.length > 0 && (
          <div className="rounded-xl border border-slate-200">
            <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">Latest payments</div>
            <ul className="max-h-36 divide-y divide-slate-100 overflow-y-auto text-xs">
              {history.slice(0, 8).map((h) => (
                <li key={h.id} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="w-[4.5rem] shrink-0 text-slate-500">{formatReadableDate(h.report_date)}</span>
                  <KindChip category={h.category} />
                  <span className="min-w-0 flex-1 truncate text-slate-600">
                    {stepOf(h.category)}
                    {h.expected_payment_date ? ` · ${formatReadableDate(h.expected_payment_date)}` : ""}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-900">{formatBDT(h.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
      </div>

      {/* Totals + save (stays in view on phones) */}
      <footer className="sticky bottom-0 flex items-center gap-3 rounded-b-2xl border-t border-slate-100 bg-white/95 p-3.5 backdrop-blur">
        <div className="min-w-0 flex-1 text-xs text-slate-600">
          <div>
            Received <b className="tabular-nums text-emerald-800">{formatBDT(received)}</b>
          </div>
          {promised > 0 && (
            <div>
              Promised <b className="tabular-nums text-amber-800">{formatBDT(promised)}</b>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={save}
          disabled={saving || lines.length === 0}
          className="h-11 rounded-xl bg-emerald-700 px-7 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </footer>
    </section>
  );
}
