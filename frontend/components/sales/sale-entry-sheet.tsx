"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BadgeCheck, Phone, Plus, Trash2, UserPlus } from "lucide-react";
import { Modal } from "@/components/ui";
import { CustomerPicker } from "@/components/meetings/customer-picker";
import { SOURCE_LABEL, STAGE_CHIP } from "@/components/meetings/meeting-options";
import { api, ApiError } from "@/lib/api";
import { cn, formatBDT, formatReadableDate, getDhakaToday } from "@/lib/utils";
import {
  PAYMENT_METHODS,
  SALES_CATEGORIES,
  type LeadPaymentItem,
  type MeetingCustomer,
  type QuickEntryLine,
  type QuickEntryResult,
  type SalesCollectionCategory,
} from "@/types";

/** How far back an executive may date an entry (admins: any day). Same as the server. */
const BACKDATE_DAYS = 7;
const MAX_COMMITS = 3;

type Tab = "new" | "onboarded" | "manual";
/** EMI for onboarded customers; New Sale / TB for the rest */
type Mode = "emi" | "sale";

interface Customer {
  lead?: MeetingCustomer;
  name: string;
  phone: string;
}

interface Commit {
  key: number;
  kind: "new_sales" | "tb" | "emi";
  amount: string;
  date: string;
}

const COMMIT_LABEL: Record<Commit["kind"], string> = { new_sales: "New Sale", tb: "TB", emi: "EMI" };

const fieldCls =
  "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-50";
const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600";

function shiftDay(d: string, n: number): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

const money = (v: string) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const categoryLabel = (k: string) => SALES_CATEGORIES.find((c) => c.key === k)?.label ?? k;

function Amount({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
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
 * Sales & Collection by customer, like setting up a meeting: pick the customer, then
 * EMI (onboarded) or New Sale / TB (not onboarded). Saved into that day's report.
 * A New Sale offers to onboard the customer; it never happens on its own.
 */
export function SaleEntrySheet({
  employeeId,
  defaultDate,
  isSupervisor,
  onClose,
  onSaved,
}: {
  /** admin / sub admin: the executive picked on the page */
  employeeId?: number;
  defaultDate: string;
  isSupervisor: boolean;
  onClose: () => void;
  onSaved: (result: QuickEntryResult) => void;
}) {
  const today = getDhakaToday();
  const minDate = isSupervisor ? undefined : shiftDay(today, -BACKDATE_DAYS);

  const [tab, setTab] = useState<Tab>("new");
  const [customer, setCustomer] = useState<Customer | null>(null);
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

  const mode: Mode = customer?.lead ? (customer.lead.is_onboarded ? "emi" : "sale") : manualMode;

  // A picked customer's latest payments (helps with EMI)
  useEffect(() => {
    const id = customer?.lead?.id;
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
  }, [customer?.lead?.id]);

  const pick = (lead: MeetingCustomer) => {
    setCustomer({ lead, name: lead.name, phone: lead.phone });
    setCommits([]);
    setError(null);
  };

  const startManual = () => {
    setTab("manual");
    setCustomer({ name: "", phone: "" });
    setCommits([]);
    setError(null);
  };

  const commitKinds: Commit["kind"][] = mode === "emi" ? ["emi"] : ["new_sales", "tb"];
  const canAddCommit = commitKinds.some((k) => commits.filter((c) => c.kind === k).length < MAX_COMMITS);
  const addCommit = () => {
    const kind = commitKinds.find((k) => commits.filter((c) => c.kind === k).length < MAX_COMMITS);
    if (kind) setCommits((cs) => [...cs, { key: Date.now(), kind, amount: "", date: "" }]);
  };

  const lines = useMemo<QuickEntryLine[]>(() => {
    const out: QuickEntryLine[] = [];
    const collect = (category: SalesCollectionCategory, v: string) => {
      if (money(v)) out.push({ category, amount: money(v), payment_method: method });
    };
    if (mode === "emi") collect("emi_collection", emiAmt);
    else {
      collect("new_sales_collection", saleAmt);
      collect("tb_collection", tbAmt);
    }
    const seq: Record<string, number> = {};
    for (const c of commits) {
      if (!money(c.amount)) continue;
      seq[c.kind] = (seq[c.kind] ?? 0) + 1;
      out.push({
        category: `${c.kind}_commit_payment_${seq[c.kind]}` as SalesCollectionCategory,
        amount: money(c.amount),
        expected_payment_date: c.date || null,
      });
    }
    return out;
  }, [mode, emiAmt, saleAmt, tbAmt, commits, method]);

  const collected = lines.filter((l) => !l.category.includes("_commit_")).reduce((t, l) => t + l.amount, 0);
  const promised = lines.filter((l) => l.category.includes("_commit_")).reduce((t, l) => t + l.amount, 0);

  const save = async () => {
    if (!customer) return;
    if (!customer.lead && !customer.name.trim() && !customer.phone.trim()) return setError("Type the customer's name or phone.");
    if (lines.length === 0) return setError("Enter at least one amount.");
    const missing = commits.find((c) => money(c.amount) && !c.date);
    if (missing) return setError(`Pick the date for the ${COMMIT_LABEL[missing.kind]} commitment.`);
    setSaving(true);
    setError(null);
    try {
      const res = await api.sales.quick({
        entry_date: date,
        employee_id: isSupervisor ? employeeId : undefined,
        lead_id: customer.lead?.id,
        customer_name: customer.lead ? undefined : customer.name.trim() || undefined,
        customer_phone: customer.lead ? undefined : customer.phone.trim() || undefined,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        lines,
      });
      onSaved(res);
      if (res.suggest_onboard) setSaved(res);
      else onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const onboardNow = async () => {
    const id = customer?.lead?.id;
    if (!id) return;
    setOnboarding(true);
    setOnboardMsg(null);
    try {
      const res = await api.leadWorkflow.onboardLead(id);
      setOnboardMsg({ ok: true, text: res.message || "Customer onboarded." });
      window.setTimeout(onClose, 1200);
    } catch (err) {
      setOnboardMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not onboard. Try again from the Call page." });
    } finally {
      setOnboarding(false);
    }
  };

  // ── 3. Saved a New Sale: offer to onboard ────────────────────────────────────
  if (saved && customer?.lead) {
    return (
      <Modal isOpen onClose={onClose} title="Sale saved" maxWidth="max-w-md">
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
            <div className="text-sm text-emerald-900">
              Saved to the report of <b>{formatReadableDate(saved.report_date)}</b>.
            </div>
          </div>
          <div className="space-y-2 rounded-xl border border-slate-200 p-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <UserPlus className="h-4 w-4 text-indigo-700" /> Onboard {customer.name || customer.phone} now?
            </div>
            <p className="text-xs text-slate-600">
              This is a new sale. Onboarding is permanent and sends the customer to the web app. You can also do it later
              from the Call page.
            </p>
            {onboardMsg && (
              <p className={cn("rounded-lg px-3 py-2 text-xs font-semibold", onboardMsg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
                {onboardMsg.text}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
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
          </div>
        </div>
      </Modal>
    );
  }

  // ── 1. Pick the customer ─────────────────────────────────────────────────────
  if (!customer) {
    return (
      <Modal isOpen onClose={onClose} title="Add sale / collection" description="Pick the customer first" maxWidth="max-w-3xl">
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
            {(
              [
                { key: "new", label: "New Sale / TB", hint: "Not onboarded" },
                { key: "onboarded", label: "EMI", hint: "Onboarded" },
                { key: "manual", label: "Not in system", hint: "Type name" },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => (t.key === "manual" ? startManual() : setTab(t.key))}
                className={cn(
                  "rounded-lg px-2 py-1.5 text-center transition-colors cursor-pointer",
                  tab === t.key ? "bg-white shadow-sm" : "text-slate-600"
                )}
              >
                <span className="block text-xs font-bold text-slate-900">{t.label}</span>
                <span className="block text-[10px] text-slate-500">{t.hint}</span>
              </button>
            ))}
          </div>
          <CustomerPicker
            key={tab}
            onboarded={tab === "onboarded"}
            employeeId={employeeId}
            refreshKey={0}
            select={{ label: "Select", onSelect: pick }}
          />
        </div>
      </Modal>
    );
  }

  // ── 2. The amounts ───────────────────────────────────────────────────────────
  const lead = customer.lead;
  return (
    <Modal isOpen onClose={onClose} title={mode === "emi" ? "EMI collection" : "New Sale / TB"} maxWidth="max-w-md">
      <div className="space-y-4">
        {/* Customer */}
        {lead ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setCustomer(null)} className="shrink-0 text-slate-500 cursor-pointer" title="Pick another customer">
                <ArrowLeft className="h-4 w-4" />
              </button>
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">{lead.name}</span>
              {lead.is_onboarded ? (
                <span className="shrink-0 rounded-full border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">Onboarded</span>
              ) : (
                <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase", STAGE_CHIP[lead.status] ?? "border-slate-300 bg-slate-100 text-slate-700")}>
                  {lead.status}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2 pl-6 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Phone className="h-3 w-3" />
                {lead.phone}
              </span>
              {lead.source && <span>{SOURCE_LABEL[lead.source] ?? lead.source}</span>}
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => { setCustomer(null); setTab("new"); }} className="text-slate-500 cursor-pointer" title="Pick from your customers">
                <ArrowLeft className="h-4 w-4" />
              </button>
              <span className="text-xs font-bold text-slate-700">Customer not in the system</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} placeholder="Name" className={fieldCls} />
              <input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} placeholder="Phone" inputMode="tel" className={fieldCls} />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(["sale", "emi"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setManualMode(m); setCommits([]); }}
                  className={cn(
                    "h-9 rounded-lg border text-xs font-bold cursor-pointer",
                    manualMode === m ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white text-slate-700"
                  )}
                >
                  {m === "sale" ? "New Sale / TB" : "EMI"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Date and payment method */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={labelCls}>Date</span>
            <input type="date" value={date} min={minDate} max={today} onChange={(e) => setDate(e.target.value)} className={fieldCls} />
          </label>
          <label className="block">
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
        {!isSupervisor && <p className="-mt-2 text-[10px] text-slate-500">Up to {BACKDATE_DAYS} days back. It goes into that day&apos;s report.</p>}

        {/* Money received */}
        {mode === "emi" ? (
          <Amount label="EMI received" value={emiAmt} onChange={setEmiAmt} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Amount label="New Sale received" value={saleAmt} onChange={setSaleAmt} />
            <Amount label="TB received" hint="Token to booking" value={tbAmt} onChange={setTbAmt} />
          </div>
        )}

        {/* Commitments */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className={cn(labelCls, "mb-0")}>Will pay later</span>
            {canAddCommit && (
              <button type="button" onClick={addCommit} className="flex items-center gap-1 text-xs font-bold text-emerald-700 cursor-pointer">
                <Plus className="h-3.5 w-3.5" /> Add commitment
              </button>
            )}
          </div>
          {commits.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              {mode === "emi" ? "Next EMI promise, if any." : "Money still to come for the sale or TB, with the date."}
            </p>
          ) : (
            commits.map((c) => (
              <div key={c.key} className="grid grid-cols-[auto_1fr_1fr_auto] items-center gap-1.5">
                {commitKinds.length > 1 ? (
                  <select
                    value={c.kind}
                    onChange={(e) => setCommits((cs) => cs.map((x) => (x.key === c.key ? { ...x, kind: e.target.value as Commit["kind"] } : x)))}
                    className={cn(fieldCls, "w-24 px-2 text-xs font-bold")}
                  >
                    {commitKinds.map((k) => (
                      <option key={k} value={k} disabled={k !== c.kind && commits.filter((x) => x.kind === k).length >= MAX_COMMITS}>
                        {COMMIT_LABEL[k]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="w-12 text-xs font-bold text-slate-700">{COMMIT_LABEL[c.kind]}</span>
                )}
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  value={c.amount}
                  onChange={(e) => setCommits((cs) => cs.map((x) => (x.key === c.key ? { ...x, amount: e.target.value } : x)))}
                  placeholder="৳ amount"
                  className={cn(fieldCls, "px-2 tabular-nums")}
                />
                <input
                  type="date"
                  value={c.date}
                  min={date}
                  onChange={(e) => setCommits((cs) => cs.map((x) => (x.key === c.key ? { ...x, date: e.target.value } : x)))}
                  className={cn(fieldCls, "px-2 text-xs")}
                />
                <button
                  type="button"
                  onClick={() => setCommits((cs) => cs.filter((x) => x.key !== c.key))}
                  className="flex h-10 w-8 items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Remove"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Reference and note */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={labelCls}>Reference</span>
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt / cheque no." className={fieldCls} />
          </label>
          <label className="block">
            <span className={labelCls}>Note</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" className={fieldCls} />
          </label>
        </div>

        {/* This customer's latest payments */}
        {lead && history && history.length > 0 && (
          <div className="rounded-xl border border-slate-200">
            <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">Latest payments</div>
            <ul className="max-h-32 divide-y divide-slate-100 overflow-y-auto text-xs">
              {history.slice(0, 6).map((h) => (
                <li key={h.id} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="w-20 shrink-0 text-slate-500">{formatReadableDate(h.report_date)}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    {categoryLabel(h.category)}
                    {h.expected_payment_date ? ` · due ${formatReadableDate(h.expected_payment_date)}` : ""}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-900">{formatBDT(h.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}

        <div className="flex items-center gap-3 border-t border-slate-100 pt-3">
          <div className="min-w-0 flex-1 text-xs text-slate-600">
            <div>
              Received <b className="tabular-nums text-emerald-800">{formatBDT(collected)}</b>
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
            className="h-11 rounded-xl bg-emerald-700 px-6 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
