"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarDays, MapPin, Pencil, Plus, RefreshCw, Tent, Trash2, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, Modal, Skeleton } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn, formatReadableDate, getDhakaToday } from "@/lib/utils";
import type { FairPayload, FairReport, FairReportRow, FairStats } from "@/types/fair";

const inputCls =
  "h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20";

type Phase = "running" | "upcoming" | "ended" | "off";
const PHASE: Record<Phase, { label: string; chip: string }> = {
  running: { label: "Running", chip: "bg-emerald-100 text-emerald-800" },
  upcoming: { label: "Upcoming", chip: "bg-blue-100 text-blue-800" },
  ended: { label: "Ended", chip: "bg-slate-100 text-slate-600" },
  off: { label: "Hidden", chip: "bg-rose-50 text-rose-700" },
};

function phaseOf(f: FairReportRow, today: string): Phase {
  if (!f.is_active) return "off";
  if (today && f.end_date < today) return "ended";
  if (today && f.start_date > today) return "upcoming";
  return "running";
}

function dates(f: { start_date: string; end_date: string }): string {
  return f.start_date === f.end_date
    ? formatReadableDate(f.start_date)
    : `${formatReadableDate(f.start_date)} – ${formatReadableDate(f.end_date)}`;
}

const STAGES: { key: keyof FairStats; label: string; tone: string }[] = [
  { key: "hp", label: "HP", tone: "text-emerald-700" },
  { key: "p", label: "P", tone: "text-blue-700" },
  { key: "fup", label: "FUP", tone: "text-amber-700" },
  { key: "ni", label: "NI", tone: "text-rose-700" },
  { key: "nr", label: "NR", tone: "text-slate-600" },
  { key: "onboarded", label: "Onboarded", tone: "text-indigo-700" },
];

function StageStrip({ s }: { s: FairStats }) {
  return (
    // 3 per row on a phone (2 rows), 6 in one row on wider screens
    <div className="grid grid-cols-3 gap-1.5 text-center sm:grid-cols-6 sm:gap-1">
      {STAGES.map((st) => (
        <div key={st.key} className="min-w-0 rounded-lg bg-white/70 py-1.5 ring-1 ring-slate-100">
          <div className={cn("text-sm font-bold tabular-nums", st.tone)}>{s[st.key]}</div>
          <div className="truncate px-1 text-[10px] font-semibold uppercase text-slate-500">{st.label}</div>
        </div>
      ))}
    </div>
  );
}

const EMPTY: FairPayload = { name: "", start_date: "", end_date: "", place: "", is_active: true };

/** Settings → Fairs: admin sets up the fairs executives pick when they save fair numbers. */
export function FairsSection() {
  const { isAdmin, isSubAdmin, canDelete } = useAuth();
  const allowed = isAdmin || isSubAdmin;
  const [today, setToday] = useState("");
  const [data, setData] = useState<FairReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FairReportRow | "new" | null>(null);
  const [form, setForm] = useState<FairPayload>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<FairReportRow | null>(null);

  useEffect(() => setToday(getDhakaToday()), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.fairs.report());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the fairs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);

  const openNew = () => {
    setForm({ ...EMPTY, start_date: today, end_date: today });
    setFormError(null);
    setEditing("new");
  };
  const openEdit = (f: FairReportRow) => {
    setForm({ name: f.name, start_date: f.start_date, end_date: f.end_date, place: f.place ?? "", is_active: f.is_active });
    setFormError(null);
    setEditing(f);
  };

  const save = async () => {
    if (form.name.trim().length < 2) return setFormError("Enter the fair name.");
    if (!form.start_date || !form.end_date) return setFormError("Choose the start and end date.");
    if (form.end_date < form.start_date) return setFormError("End date cannot be before the start date.");
    setSaving(true);
    setFormError(null);
    try {
      const payload = { ...form, name: form.name.trim(), place: form.place?.trim() || null };
      if (editing === "new") await api.fairs.create(payload);
      else if (editing?.crm_id) await api.fairs.update(editing.id, { is_active: form.is_active });
      else if (editing) await api.fairs.update(editing.id, payload);
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not save the fair.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    setSaving(true);
    try {
      await api.fairs.remove(toDelete.id);
      setToDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the fair.");
      setToDelete(null);
    } finally {
      setSaving(false);
    }
  };

  if (!allowed) return null;

  const fromCrm = editing !== null && editing !== "new" && !!editing.crm_id;

  const fairs = data?.fairs ?? [];
  const noFair = data?.no_fair;

  return (
    <Card id="fairs" className="scroll-mt-20">
      <CardHeader>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Tent className="h-4 w-4 text-amber-600" />
              Fairs
            </CardTitle>
            <p className="mt-0.5 text-xs text-slate-500">Fairs executives pick when they save fair numbers, and the leads each fair brought. Fairs made in the CRM show here on their own.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openNew}
              className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white active:bg-emerald-800 sm:h-9 sm:flex-none sm:text-xs cursor-pointer"
            >
              <Plus className="h-4 w-4" /> New fair
            </button>
            <button
              type="button"
              onClick={load}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 sm:h-9 sm:w-9 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
      <div className="space-y-4">

        {error && <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}

        {noFair && noFair.total > 0 && (
          <div className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-bold text-amber-900">
                  {noFair.total} fair lead{noFair.total > 1 ? "s have" : " has"} no fair selected
                </p>
                <p className="break-words text-xs leading-relaxed text-amber-800">
                  Saved under &quot;Fair not in list&quot;. Add the fair below, then executives set it from Call page → Fair Leads → Leads without a fair.
                </p>
              </div>
            </div>
            <StageStrip s={noFair} />
          </div>
        )}

        {loading && !data ? (
          <div className="grid gap-3 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40" />)}
          </div>
        ) : fairs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
            <Tent className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-700">No fairs yet</p>
            <p className="text-xs text-slate-500">Add a fair so executives can pick it when they save fair numbers.</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {fairs.map((f) => {
              const ph = PHASE[phaseOf(f, today)];
              return (
                <article key={f.id} className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-3">
                  <header className="flex items-start gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
                      <Tent className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h3 className="truncate text-sm font-bold text-slate-900">{f.name}</h3>
                        <span className={cn("shrink-0 rounded-full px-2 py-px text-[10px] font-bold", ph.chip)}>{ph.label}</span>
                        {f.crm_id && (
                          <span className="shrink-0 rounded-full bg-rose-50 px-2 py-px text-[10px] font-bold text-rose-700 ring-1 ring-rose-200" title="Made in the CRM">
                            {f.crm_removed_at ? "Deleted in CRM" : "CRM"}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                        <span className="flex items-center gap-1 whitespace-nowrap"><CalendarDays className="h-3 w-3 shrink-0" />{dates(f)}</span>
                        {f.place && <span className="flex min-w-0 items-center gap-1 break-words"><MapPin className="h-3 w-3 shrink-0" />{f.place}</span>}
                      </div>
                      {f.description && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-600 [overflow-wrap:anywhere]" title={f.description}>
                          {f.description}
                        </p>
                      )}
                    </div>
                    <button type="button" onClick={() => openEdit(f)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 active:bg-slate-100 cursor-pointer" title="Edit">
                      <Pencil className="h-4 w-4" />
                    </button>
                    {/* a CRM fair can be deleted here only once it is gone from the CRM and has no leads */}
                    {canDelete && (!f.crm_id || (!!f.crm_removed_at && f.stats.total === 0)) && (
                      <button type="button" onClick={() => setToDelete(f)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 active:bg-rose-50 hover:text-rose-600 cursor-pointer" title="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </header>
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <span className="text-2xl font-bold tabular-nums text-slate-900">{f.stats.total}</span>
                      <span className="ml-1 text-xs font-semibold text-slate-500">leads</span>
                    </div>
                    <div className="text-right text-[11px] leading-tight text-slate-500">
                      <span className="flex items-center justify-end gap-1 whitespace-nowrap"><Users className="h-3 w-3" />{f.executives} executive{f.executives === 1 ? "" : "s"}</span>
                      {f.stats.no_name > 0 && <span className="block whitespace-nowrap font-semibold text-amber-700">{f.stats.no_name} name pending</span>}
                    </div>
                  </div>
                  <StageStrip s={f.stats} />
                </article>
              );
            })}
          </div>
        )}
      </div>
      </CardContent>

      <Modal isOpen={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New fair" : "Edit fair"} maxWidth="max-w-md">
        <div className="space-y-3 p-4">
          {fromCrm && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              Made in the CRM. Change the name and dates in the CRM; here you can only show or hide it.
            </p>
          )}
          <fieldset disabled={fromCrm} className="space-y-3 disabled:opacity-60">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-700">Fair name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. REHAB Housing Fair" className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700">From</span>
              <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value, end_date: form.end_date < e.target.value ? e.target.value : form.end_date })} className={inputCls} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700">To</span>
              <input type="date" value={form.end_date} min={form.start_date || undefined} onChange={(e) => setForm({ ...form, end_date: e.target.value })} className={inputCls} />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-700">Place</span>
            <input value={form.place ?? ""} onChange={(e) => setForm({ ...form, place: e.target.value })} placeholder="e.g. ICCB, Dhaka" className={inputCls} />
          </label>
          </fieldset>
          <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5">
            <span>
              <span className="block text-sm font-semibold text-slate-800">Show to executives</span>
              <span className="block text-[11px] text-slate-500">Turn off to hide it from the fair list</span>
            </span>
            <input type="checkbox" checked={form.is_active ?? true} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="h-5 w-5 accent-emerald-700" />
          </label>
          {formError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{formError}</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => setEditing(null)} className="h-11 flex-1 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 cursor-pointer">Cancel</button>
            <button type="button" onClick={save} disabled={saving} className="h-11 flex-[1.4] rounded-xl bg-emerald-700 text-sm font-bold text-white disabled:opacity-50 cursor-pointer">
              {saving ? "Saving…" : "Save fair"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={toDelete !== null} onClose={() => setToDelete(null)} title="Delete fair" maxWidth="max-w-sm">
        <div className="space-y-3 p-4 text-sm text-slate-700">
          <p>
            {toDelete?.crm_id ? (
              <>Delete <b>{toDelete.name}</b>? It was deleted in the CRM and has no leads, so nothing else changes.</>
            ) : (
              <>Delete <b>{toDelete?.name}</b>? Its {toDelete?.stats.total ?? 0} leads stay with the executives, as fair leads with no fair.</>
            )}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setToDelete(null)} className="h-11 flex-1 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 cursor-pointer">Cancel</button>
            <button type="button" onClick={remove} disabled={saving} className="h-11 flex-1 rounded-xl bg-rose-600 text-sm font-bold text-white disabled:opacity-50 cursor-pointer">Delete</button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
