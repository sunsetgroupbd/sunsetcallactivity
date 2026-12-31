"use client";

/**
 * Fair Leads: at a fair the executive types phone numbers (+ an optional name beside each),
 * saves them all at once, and fills in the missing names / stage later.
 * Full screen on a phone, a centred panel on a computer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Loader2,
  MapPin,
  Phone,
  Plus,
  Tent,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn, formatReadableDate } from "@/lib/utils";
import { ALL_STAGES } from "@/components/meetings/meeting-options";
import type { WorkflowLeadStatus } from "@/types";
import type { Fair, FairLeadItem, PhoneCheckResult } from "@/types/fair";

type Step = "numbers" | "review" | "details" | "no_fair";
type Row = { key: number; value: string; name: string };
const NOT_LISTED = "none";

/** '01712-345678', '+8801712345678', '1712345678' -> '01712345678'; null if not a BD mobile. Same rule as the server. */
export function cleanBdMobile(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("880")) d = d.slice(2);
  else if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return /^01[3-9]\d{8}$/.test(d) ? d : null;
}

function fairDates(f: Fair): string {
  return f.start_date === f.end_date
    ? formatReadableDate(f.start_date)
    : `${formatReadableDate(f.start_date)} – ${formatReadableDate(f.end_date)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Short from–to for the chip next to the name: "17–31 Dec", "28 Dec – 3 Jan", "17 Dec" */
function shortDates(f: Fair): string {
  const part = (d: string) => {
    const [, m, day] = d.split("-").map(Number);
    return { day, mon: MONTHS[(m || 1) - 1] ?? "" };
  };
  const a = part(f.start_date);
  const b = part(f.end_date);
  if (f.start_date === f.end_date) return `${a.day} ${a.mon}`;
  if (a.mon === b.mon && f.start_date.slice(0, 4) === f.end_date.slice(0, 4)) return `${a.day}–${b.day} ${a.mon}`;
  return `${a.day} ${a.mon} – ${b.day} ${b.mon}`;
}

const PHONE_IN_TEXT = /(?:\+?880|0)?1[3-9](?:[\s-]?\d){8}/g;

/** a pasted line -> numbers in it; one number with other text = that text is the name */
function parsePastedLine(line: string): { value: string; name: string }[] {
  const found = line.match(PHONE_IN_TEXT) ?? [];
  if (found.length === 0) return line.trim() ? [{ value: line.trim(), name: "" }] : [];
  if (found.length > 1) return found.map((value) => ({ value: value.trim(), name: "" }));
  const phone = found[0] ?? "";
  const name = line.replace(phone, " ").replace(/[,;\t|:]+/g, " ").replace(/\s+/g, " ").trim();
  return [{ value: phone.trim(), name }];
}

function errText(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function FairLeadsSheet({
  open,
  employeeId,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** admin / sub admin entering for an executive */
  employeeId?: number;
  onClose: () => void;
  /** called after anything was saved, so the lead list can refresh */
  onSaved: () => void;
}) {
  const [step, setStep] = useState<Step>("numbers");
  const [fairs, setFairs] = useState<Fair[]>([]);
  const [allFairs, setAllFairs] = useState<Fair[]>([]);
  const [fairId, setFairId] = useState<string>("");
  const [rows, setRows] = useState<Row[]>([{ key: 1, value: "", name: "" }]);
  const nextKey = useRef(2);
  const inputs = useRef<Map<number, HTMLInputElement>>(new Map());
  const nameInputs = useRef<Map<number, HTMLInputElement>>(new Map());
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [check, setCheck] = useState<PhoneCheckResult | null>(null);
  const [details, setDetails] = useState<FairLeadItem[]>([]);
  const [edits, setEdits] = useState<Record<number, { name?: string; status?: WorkflowLeadStatus }>>({});
  const [pending, setPending] = useState({ no_name: 0, no_fair: 0 });
  const [noFair, setNoFair] = useState<FairLeadItem[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [assignTo, setAssignTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadPending = useCallback(async () => {
    try {
      const r = await api.fairs.myLeads("no_name", employeeId);
      setPending({ no_name: r.no_name, no_fair: r.no_fair });
    } catch {
      // the banner is optional
    }
  }, [employeeId]);

  // fresh start each time it opens
  useEffect(() => {
    if (!open) return;
    setStep("numbers");
    setRows([{ key: 1, value: "", name: "" }]);
    nextKey.current = 2;
    setFocusKey(1);
    setCheck(null);
    setDetails([]);
    setEdits({});
    setError(null);
    api.fairs
      .list(true)
      .then((list) => {
        setFairs(list);
        setFairId(list.length === 1 ? String(list[0].id) : list.length === 0 ? NOT_LISTED : "");
      })
      .catch(() => {
        setFairs([]);
        setFairId(NOT_LISTED);
      });
    loadPending();
  }, [open, loadPending]);

  useEffect(() => {
    if (focusKey == null) return;
    inputs.current.get(focusKey)?.focus();
    setFocusKey(null);
  }, [focusKey, rows]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // ── number rows ───────────────────────────────────────────────────────────
  const counts = useMemo(() => {
    const seen = new Map<string, number>();
    for (const r of rows) {
      const c = cleanBdMobile(r.value);
      if (c) seen.set(c, (seen.get(c) ?? 0) + 1);
    }
    return seen;
  }, [rows]);
  const validCount = counts.size;

  const rowState = (r: Row): "empty" | "ok" | "bad" | "twice" => {
    if (!r.value.trim()) return "empty";
    const c = cleanBdMobile(r.value);
    if (!c) return r.value.replace(/\D/g, "").length >= 11 ? "bad" : "empty";
    return (counts.get(c) ?? 0) > 1 ? "twice" : "ok";
  };

  const addRow = (after?: number, value = "") => {
    const key = nextKey.current++;
    setRows((prev) => {
      const i = after == null ? prev.length : prev.findIndex((r) => r.key === after) + 1;
      const copy = [...prev];
      copy.splice(i, 0, { key, value, name: "" });
      return copy;
    });
    setFocusKey(key);
  };

  const setRow = (key: number, value: string) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, value } : r)));
  const setName = (key: number, name: string) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, name } : r)));

  const removeRow = (key: number) =>
    setRows((prev) => (prev.length === 1 ? [{ key: prev[0].key, value: "", name: "" }] : prev.filter((r) => r.key !== key)));

  /** pasting several numbers (one per line, or comma separated) fills several rows; "01712345678 Rahim" keeps the name too */
  const onPaste = (key: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const parts = e.clipboardData.getData("text").split(/[\n\r]+/).flatMap(parsePastedLine);
    if (parts.length < 2 && !(parts.length === 1 && parts[0].name)) return;
    e.preventDefault();
    setRows((prev) => {
      const i = prev.findIndex((r) => r.key === key);
      const fresh = parts.map((p) => ({ key: nextKey.current++, ...p }));
      const copy = [...prev];
      // an empty row is replaced; a filled one keeps its number and the pasted ones go after it
      if (prev[i].value.trim()) copy.splice(i + 1, 0, ...fresh);
      else copy.splice(i, 1, ...fresh);
      return copy;
    });
  };

  // ── save numbers ─────────────────────────────────────────────────────────
  const filled = () => rows.filter((r) => r.value.trim());
  const phones = () => filled().map((r) => r.value);
  const chosenFair = fairId && fairId !== NOT_LISTED ? Number(fairId) : null;

  const doSave = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = filled();
      const names = list.map((r) => r.name.trim());
      const res = await api.fairs.addLeads(
        list.map((r) => r.value),
        chosenFair,
        employeeId,
        names.some(Boolean) ? names : undefined
      );
      onSaved();
      if (res.created.length === 0) {
        setError("Nothing new to save: these numbers are already leads.");
        setCheck(res.check);
        setStep("review");
        return;
      }
      setDetails(res.created);
      setEdits({});
      setToast(`${res.created.length} fair lead${res.created.length > 1 ? "s" : ""} saved`);
      setStep("details");
      loadPending();
    } catch (err) {
      setError(errText(err, "Could not save the numbers."));
    } finally {
      setBusy(false);
    }
  };

  const onSaveNumbers = async () => {
    if (!fairId) {
      setError("Choose the fair first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.fairs.checkNumbers(phones(), employeeId);
      setCheck(res);
      if (res.invalid.length || res.existing.length || res.repeated.length) {
        setStep("review");
        setBusy(false);
        return;
      }
    } catch (err) {
      setError(errText(err, "Could not check the numbers."));
      setBusy(false);
      return;
    }
    await doSave();
  };

  // ── name / stage ─────────────────────────────────────────────────────────
  const openPendingDetails = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.fairs.myLeads("no_name", employeeId);
      setDetails(r.items);
      setEdits({});
      setStep("details");
    } catch (err) {
      setError(errText(err, "Could not load the leads."));
    } finally {
      setBusy(false);
    }
  };

  const changed = Object.entries(edits).filter(([id, e]) => {
    const lead = details.find((d) => d.id === Number(id));
    if (!lead) return false;
    return (e.name !== undefined && e.name.trim() !== lead.name) || (e.status !== undefined && e.status !== lead.status);
  });

  const saveDetails = async () => {
    if (!changed.length) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.fairs.saveDetails(
        changed.map(([id, e]) => ({ id: Number(id), ...(e.name !== undefined ? { name: e.name.trim() } : {}), ...(e.status ? { status: e.status } : {}) }))
      );
      onSaved();
      onClose();
    } catch (err) {
      setError(errText(err, "Could not save the details."));
    } finally {
      setBusy(false);
    }
  };

  // ── leads without a fair ─────────────────────────────────────────────────
  const openNoFair = async () => {
    setBusy(true);
    setError(null);
    try {
      const [r, list] = await Promise.all([api.fairs.myLeads("no_fair", employeeId), api.fairs.list(false)]);
      setNoFair(r.items);
      setPicked(new Set(r.items.map((i) => i.id)));
      const active = list.filter((f) => f.is_active);
      setAllFairs(active);
      setAssignTo(active.length === 1 ? String(active[0].id) : "");
      setStep("no_fair");
    } catch (err) {
      setError(errText(err, "Could not load the leads."));
    } finally {
      setBusy(false);
    }
  };

  const assign = async () => {
    if (!assignTo || picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.fairs.assignFair([...picked], Number(assignTo));
      onSaved();
      setToast(`Fair set for ${r.updated} lead${r.updated > 1 ? "s" : ""}`);
      await loadPending();
      setStep("numbers");
    } catch (err) {
      setError(errText(err, "Could not set the fair."));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const title = { numbers: "Add Fair Leads", review: "Check numbers", details: "Name & stage", no_fair: "Leads without a fair" }[step];
  const back = step === "numbers" ? null : () => setStep("numbers");

  return (
    <div className="fixed inset-0 z-50 flex sm:items-center sm:justify-center sm:bg-black/50 sm:p-4" role="dialog" aria-modal="true">
      <div className="flex h-full w-full flex-col bg-slate-50 sm:h-[88vh] sm:max-w-md sm:overflow-hidden sm:rounded-2xl sm:shadow-2xl">
        {/* app bar */}
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-2 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={back ?? onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 active:bg-slate-100 cursor-pointer"
            aria-label={back ? "Back" : "Close"}
          >
            {back ? <ArrowLeft className="h-5 w-5" /> : <X className="h-5 w-5" />}
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-slate-900">{title}</h2>
            {step === "numbers" && <p className="text-[11px] text-slate-500">Name is optional: add it now or later</p>}
          </div>
          {step === "details" && (
            <button type="button" onClick={onClose} className="rounded-full px-3 py-2 text-sm font-bold text-slate-500 active:bg-slate-100 cursor-pointer">
              Later
            </button>
          )}
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {error && (
            <p className="mx-3 mt-3 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700">
              <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
              {error}
            </p>
          )}

          {step === "numbers" && (
            <div className="space-y-4 p-3">
              {(pending.no_name > 0 || pending.no_fair > 0) && (
                <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {pending.no_name > 0 && (
                    <button type="button" onClick={openPendingDetails} className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-slate-50 cursor-pointer">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-800">{pending.no_name}</span>
                      <span className="flex-1 text-sm font-semibold text-slate-800">Leads need a name</span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </button>
                  )}
                  {pending.no_fair > 0 && (
                    <button type="button" onClick={openNoFair} className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-slate-50 cursor-pointer">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-700">{pending.no_fair}</span>
                      <span className="flex-1 text-sm font-semibold text-slate-800">Leads without a fair</span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </button>
                  )}
                </div>
              )}

              {/* fair */}
              <section>
                <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Fair</h3>
                <div className="space-y-2">
                  {fairs.map((f) => (
                    <FairOption key={f.id} fair={f} selected={fairId === String(f.id)} onSelect={() => setFairId(String(f.id))} />
                  ))}
                  <button
                    type="button"
                    onClick={() => setFairId(NOT_LISTED)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-2xl border bg-white px-3.5 py-3 text-left cursor-pointer",
                      fairId === NOT_LISTED ? "border-emerald-600 ring-2 ring-emerald-600/20" : "border-slate-200"
                    )}
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                      <Tent className="h-4 w-4" />
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-bold text-slate-800">Fair not in list</span>
                      <span className="block text-[11px] text-slate-500">
                        {fairs.length === 0 ? "No fair set up yet. Admin can add it; you can set it later." : "Set the fair later"}
                      </span>
                    </span>
                    {fairId === NOT_LISTED && <Check className="h-5 w-5 text-emerald-700" />}
                  </button>
                </div>
              </section>

              {/* numbers */}
              <section>
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Phone numbers <span className="font-semibold normal-case tracking-normal text-slate-400">· name optional</span>
                  </h3>
                  <span className="text-[11px] font-semibold text-slate-500">Paste many at once too</span>
                </div>
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {rows.map((r, i) => {
                    const st = rowState(r);
                    return (
                      <li key={r.key} className="flex items-center gap-2 px-3 py-1.5">
                        <span className="w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-slate-400">{i + 1}</span>
                        <input
                          ref={(el) => {
                            if (el) inputs.current.set(r.key, el);
                            else inputs.current.delete(r.key);
                          }}
                          type="tel"
                          inputMode="tel"
                          autoComplete="off"
                          enterKeyHint="next"
                          placeholder="01XXXXXXXXX"
                          value={r.value}
                          onChange={(e) => setRow(r.key, e.target.value)}
                          onPaste={(e) => onPaste(r.key, e)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              nameInputs.current.get(r.key)?.focus();
                            } else if (e.key === "Backspace" && !r.value && rows.length > 1) {
                              e.preventDefault();
                              const prev = rows[i - 1] ?? rows[i + 1];
                              removeRow(r.key);
                              if (prev) setFocusKey(prev.key);
                            }
                          }}
                          className="h-11 w-[8.25rem] shrink-0 bg-transparent font-mono text-base tracking-wide text-slate-900 placeholder:text-slate-300 focus:outline-none sm:w-[9rem]"
                        />
                        <input
                          ref={(el) => {
                            if (el) nameInputs.current.set(r.key, el);
                            else nameInputs.current.delete(r.key);
                          }}
                          type="text"
                          autoComplete="off"
                          autoCapitalize="words"
                          enterKeyHint="next"
                          maxLength={200}
                          placeholder="Name (optional)"
                          aria-label={`Name for number ${i + 1}`}
                          value={r.name}
                          onChange={(e) => setName(r.key, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addRow(r.key);
                            } else if (e.key === "Backspace" && !r.name) {
                              e.preventDefault();
                              inputs.current.get(r.key)?.focus();
                            }
                          }}
                          className="h-9 min-w-0 flex-1 rounded-lg bg-slate-50 px-2 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                        {st === "ok" && <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-label="Valid" />}
                        {st === "bad" && <span className="shrink-0 text-[10px] font-bold text-rose-600">Wrong</span>}
                        {st === "twice" && <span className="shrink-0 text-[10px] font-bold text-amber-600">Twice</span>}
                        {(r.value || r.name || rows.length > 1) && (
                          <button
                            type="button"
                            onClick={() => removeRow(r.key)}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 active:bg-slate-100 cursor-pointer"
                            aria-label="Remove number"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  onClick={() => addRow()}
                  className="mt-2 flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 text-sm font-bold text-emerald-800 active:bg-emerald-100 cursor-pointer"
                >
                  <Plus className="h-5 w-5" /> Add number
                </button>
              </section>
            </div>
          )}

          {step === "review" && check && (
            <div className="space-y-3 p-3">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="text-2xl font-bold tabular-nums text-emerald-800">{check.new.length}</div>
                <div className="text-xs font-semibold text-emerald-900">new number{check.new.length === 1 ? "" : "s"} will be saved</div>
              </div>
              {check.existing.length > 0 && (
                <ReviewList title={`Already a lead: skipped (${check.existing.length})`} tone="amber">
                  {check.existing.map((e) => (
                    <li key={e.phone} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <span className="font-mono text-sm text-slate-800">{e.phone}</span>
                      <span className="truncate text-right text-[11px] text-slate-500">
                        {e.mine ? "Your lead" : e.owner_name ? `${e.owner_name}'s lead` : "Another lead"}
                        {e.lead_name !== e.phone ? ` · ${e.lead_name}` : ""}
                      </span>
                    </li>
                  ))}
                </ReviewList>
              )}
              {check.invalid.length > 0 && (
                <ReviewList title={`Not a mobile number (${check.invalid.length})`} tone="rose">
                  {check.invalid.map((p, i) => (
                    <li key={`${p}-${i}`} className="px-3.5 py-2.5 font-mono text-sm text-rose-700">{p}</li>
                  ))}
                </ReviewList>
              )}
              {check.repeated.length > 0 && (
                <ReviewList title={`Typed twice: saved once (${check.repeated.length})`} tone="slate">
                  {check.repeated.map((p) => (
                    <li key={p} className="px-3.5 py-2.5 font-mono text-sm text-slate-700">{p}</li>
                  ))}
                </ReviewList>
              )}
            </div>
          )}

          {step === "details" && (
            <div className="space-y-2.5 p-3">
              <p className="px-1 text-xs text-slate-500">Add the name and stage now or later. You can also do it while calling.</p>
              {details.length === 0 && <p className="py-8 text-center text-sm text-slate-500">All fair leads have a name.</p>}
              {details.map((d) => {
                const e = edits[d.id] ?? {};
                const stage = e.status ?? d.status;
                return (
                  <div key={d.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-mono text-sm font-semibold text-slate-800">
                        <Phone className="h-3.5 w-3.5 text-slate-400" />
                        {d.phone}
                      </span>
                      {d.fair_name && <span className="truncate text-[10px] font-semibold text-slate-500">{d.fair_name}</span>}
                    </div>
                    <input
                      value={e.name ?? d.name}
                      onChange={(ev) => setEdits((prev) => ({ ...prev, [d.id]: { ...prev[d.id], name: ev.target.value } }))}
                      placeholder="Customer name"
                      autoComplete="off"
                      enterKeyHint="next"
                      className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                    <div className="grid grid-cols-5 gap-1.5">
                      {ALL_STAGES.map((s) => (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => setEdits((prev) => ({ ...prev, [d.id]: { ...prev[d.id], status: s.key } }))}
                          className={cn(
                            "h-9 rounded-lg border text-xs font-bold cursor-pointer",
                            stage === s.key ? s.chip + " ring-2 ring-offset-1 ring-slate-300" : "border-slate-200 bg-white text-slate-500"
                          )}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {step === "no_fair" && (
            <div className="space-y-4 p-3">
              <section>
                <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Set this fair</h3>
                {allFairs.length === 0 ? (
                  <p className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-600">
                    No fair is set up yet. Ask admin to add it, then come back here.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {allFairs.map((f) => (
                      <FairOption key={f.id} fair={f} selected={assignTo === String(f.id)} onSelect={() => setAssignTo(String(f.id))} />
                    ))}
                  </div>
                )}
              </section>
              <section>
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Leads ({picked.size}/{noFair.length})</h3>
                  <button
                    type="button"
                    onClick={() => setPicked(picked.size === noFair.length ? new Set() : new Set(noFair.map((n) => n.id)))}
                    className="text-[11px] font-bold text-emerald-700 cursor-pointer"
                  >
                    {picked.size === noFair.length ? "Clear" : "Select all"}
                  </button>
                </div>
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {noFair.map((n) => {
                    const on = picked.has(n.id);
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (on) next.delete(n.id);
                              else next.add(n.id);
                              return next;
                            })
                          }
                          className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left active:bg-slate-50 cursor-pointer"
                        >
                          <span className={cn("flex h-5 w-5 items-center justify-center rounded-md border", on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300")}>
                            {on && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="flex-1">
                            <span className="block text-sm font-semibold text-slate-800">{n.name || n.phone}</span>
                            <span className="block text-[11px] text-slate-500">
                              {n.name ? `${n.phone} · ` : ""}added {formatReadableDate(n.lead_date)}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          )}
        </div>

        {/* bottom action bar */}
        <footer className="border-t border-slate-200 bg-white px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {step === "numbers" && (
            <button
              type="button"
              onClick={onSaveNumbers}
              disabled={busy || validCount === 0 || !fairId}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-base font-bold text-white active:bg-emerald-800 disabled:bg-slate-300 cursor-pointer"
            >
              {busy && <Loader2 className="h-5 w-5 animate-spin" />}
              {validCount === 0 ? "Add numbers to save" : !fairId ? "Choose the fair" : `Save ${validCount} number${validCount > 1 ? "s" : ""}`}
            </button>
          )}
          {step === "review" && (
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep("numbers")} className="h-12 flex-1 rounded-2xl border border-slate-300 text-sm font-bold text-slate-700 active:bg-slate-50 cursor-pointer">
                Fix numbers
              </button>
              <button
                type="button"
                onClick={doSave}
                disabled={busy || !check?.new.length}
                className="flex h-12 flex-[1.4] items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-sm font-bold text-white active:bg-emerald-800 disabled:bg-slate-300 cursor-pointer"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Save {check?.new.length ?? 0} new
              </button>
            </div>
          )}
          {step === "details" && (
            <button
              type="button"
              onClick={saveDetails}
              disabled={busy}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-base font-bold text-white active:bg-emerald-800 disabled:bg-slate-300 cursor-pointer"
            >
              {busy && <Loader2 className="h-5 w-5 animate-spin" />}
              {changed.length ? `Save details (${changed.length})` : "Done"}
            </button>
          )}
          {step === "no_fair" && (
            <button
              type="button"
              onClick={assign}
              disabled={busy || !assignTo || picked.size === 0}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-base font-bold text-white active:bg-emerald-800 disabled:bg-slate-300 cursor-pointer"
            >
              {busy && <Loader2 className="h-5 w-5 animate-spin" />}
              Set fair for {picked.size} lead{picked.size === 1 ? "" : "s"}
            </button>
          )}
        </footer>

        {toast && (
          <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4">
            <span className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-lg">{toast}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function FairOption({ fair, selected, onSelect }: { fair: Fair; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border bg-white px-3.5 py-3 text-left cursor-pointer",
        selected ? "border-emerald-600 ring-2 ring-emerald-600/20" : "border-slate-200"
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
        <Tent className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-bold text-slate-900">{fair.name}</span>
          <span
            className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"
            title={fairDates(fair)}
          >
            <CalendarDays className="h-2.5 w-2.5" />
            {shortDates(fair)}
          </span>
        </span>
        {(fair.place || fair.description) && (
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
            {fair.place && (
              <span className="flex min-w-0 items-center gap-1">
                <MapPin className="h-3 w-3 shrink-0" />
                <span className="truncate">{fair.place}</span>
              </span>
            )}
            {fair.description && <span className="min-w-0 truncate">{fair.description}</span>}
          </span>
        )}
      </span>
      {selected && <Check className="h-5 w-5 shrink-0 text-emerald-700" />}
    </button>
  );
}

function ReviewList({ title, tone, children }: { title: string; tone: "amber" | "rose" | "slate"; children: React.ReactNode }) {
  const head = { amber: "text-amber-800", rose: "text-rose-700", slate: "text-slate-600" }[tone];
  return (
    <section>
      <h3 className={cn("mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider", head)}>{title}</h3>
      <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">{children}</ul>
    </section>
  );
}
