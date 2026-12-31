"use client";

import { useEffect, useMemo, useState } from "react";
import { Ban, Building, Briefcase, ChevronDown, MapPin, Phone, RotateCcw, Tent, Trash2, Users } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import type {
  MeetingCustomer,
  MeetingHeadcount,
  MeetingPurpose,
  OutdoorVisitLog,
  OutdoorVisitType,
  WorkflowLeadStatus,
} from "@/types";
import { CountStepper } from "./count-stepper";
import {
  ALL_STAGES,
  purposeRule,
  SOURCE_LABEL,
  STAGE_CHIP,
  TYPE_META,
  type DutyType,
  dhakaNowOption,
  durationLabel,
  isCustomerType,
  matchOption,
  plusMinutes,
  timeOptionsWith,
  toMinutes,
} from "./meeting-options";

export type SheetTarget =
  | { kind: "customer"; customer: MeetingCustomer; visitType: "indoor" | "client_site" }
  | { kind: "duty"; visitType: DutyType }
  | { kind: "edit"; log: OutdoorVisitLog };

type Counts = Required<{ [K in keyof MeetingHeadcount]: number }>;
const NO_COUNTS: Counts = { client_count: 0, guest_count: 0, extra_client_count: 0, extra_guest_count: 0 };

const CANCEL_REASONS = ["Client did not come", "Client cancelled", "Rescheduled", "Other"];

const CUSTOMER_TYPES: { key: OutdoorVisitType; label: string; icon: typeof Building }[] = [
  { key: "indoor", label: "Indoor", icon: Building },
  { key: "client_site", label: "Outdoor", icon: MapPin },
];
const DUTY_TYPES: { key: OutdoorVisitType; label: string; icon: typeof Building }[] = [
  { key: "team", label: "Team", icon: Users },
  { key: "mg", label: "MG", icon: Briefcase },
  { key: "fair", label: "Fair Duty", icon: Tent },
];

interface CustomerInfo {
  id: number;
  name: string;
  phone?: string | null;
  source?: string | null;
  status?: string | null;
  onboarded: boolean;
}

function customerOf(target: SheetTarget): CustomerInfo | null {
  if (target.kind === "customer") {
    const c = target.customer;
    return { id: c.id, name: c.name, phone: c.phone, source: c.source, status: c.status, onboarded: c.is_onboarded };
  }
  if (target.kind === "edit" && target.log.lead_id) {
    const l = target.log;
    return {
      id: l.lead_id!,
      name: l.lead_name || l.title || "Customer",
      phone: l.lead_phone,
      source: l.lead_source,
      status: l.lead_status,
      onboarded: !!l.lead_is_onboarded,
    };
  }
  return null;
}

const selectCls =
  "h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-50";

export function MeetingSheet({
  target,
  reportDate,
  employeeId,
  locked,
  onClose,
  onSaved,
}: {
  target: SheetTarget | null;
  reportDate: string;
  employeeId?: number;
  locked: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { canDelete } = useAuth();
  const [visitType, setVisitType] = useState<OutdoorVisitType>("indoor");
  const [date, setDate] = useState(reportDate);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [purpose, setPurpose] = useState<MeetingPurpose | null>(null);
  const [counts, setCounts] = useState<Counts>(NO_COUNTS);
  const [stage, setStage] = useState<WorkflowLeadStatus | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);

  const customer = useMemo(() => (target ? customerOf(target) : null), [target]);
  const isEdit = target?.kind === "edit";

  // Fill the form each time the sheet opens
  useEffect(() => {
    if (!target) return;
    setError(null);
    setSaving(false);
    setCancelling(false);
    setCancelReason(CANCEL_REASONS[0]);
    if (target.kind === "edit") {
      const l = target.log;
      setVisitType(l.visit_type);
      setDate(l.visit_date);
      setStart(matchOption(l.departure_time));
      setEnd(matchOption(l.return_time));
      setPurpose(l.purpose ?? null);
      setCounts({
        client_count: l.client_count ?? 0,
        guest_count: l.guest_count ?? 0,
        extra_client_count: l.extra_client_count ?? 0,
        extra_guest_count: l.extra_guest_count ?? 0,
      });
      setStage((l.lead_status as WorkflowLeadStatus) ?? null);
      setShowMore(!!(l.extra_client_count || l.extra_guest_count));
    } else {
      const s = dhakaNowOption();
      setVisitType(target.visitType);
      setDate(reportDate);
      setStart(s);
      setEnd(plusMinutes(s, target.visitType === "indoor" ? 30 : 60));
      setPurpose(target.kind === "customer" ? purposeRule(target.visitType, target.customer.is_onboarded).fallback : null);
      setCounts(target.kind === "customer" && target.visitType === "indoor" ? { ...NO_COUNTS, client_count: 1 } : NO_COUNTS);
      setStage(target.kind === "customer" ? (target.customer.status as WorkflowLeadStatus) : null);
      setShowMore(false);
    }
  }, [target, reportDate]);

  if (!target) return null;

  const typeChoices = customer || isCustomerType(visitType) ? CUSTOMER_TYPES : DUTY_TYPES;
  const indoor = visitType === "indoor";
  const purposes = customer ? purposeRule(visitType, customer.onboarded) : { choices: [], fallback: null };
  const pickType = (t: OutdoorVisitType) => {
    setVisitType(t);
    if (customer) {
      const rule = purposeRule(t, customer.onboarded);
      setPurpose((p) => (rule.choices.some((c) => c.key === p) ? p : rule.fallback));
    }
  };
  const startMin = toMinutes(start);
  const endMin = toMinutes(end);
  const duration = startMin !== null && endMin !== null ? endMin - startMin : 0;
  const initialStage = customer?.status ?? null;

  const save = async () => {
    if (!start || !end) return setError("Pick a start and end time.");
    if (duration <= 0) return setError("End time must be after start time.");
    setError(null);
    setSaving(true);
    const headcount = indoor
      ? {
          client_count: counts.client_count || null,
          guest_count: counts.guest_count || null,
          extra_client_count: counts.extra_client_count || null,
          extra_guest_count: counts.extra_guest_count || null,
        }
      : {};
    const stageChange =
      customer && !customer.onboarded && stage && stage !== initialStage ? { lead_status: stage } : {};
    try {
      let saved: OutdoorVisitLog;
      if (target.kind === "edit") {
        saved = await api.meetings.updateOutdoorLog(target.log.id, {
          visit_date: date,
          visit_type: visitType,
          departure_time: start,
          return_time: end,
          purpose: customer ? purpose ?? purposes.fallback : null,
          ...headcount,
          ...stageChange,
        });
      } else {
        saved = await api.meetings.createOutdoorLog({
          visit_date: date,
          visit_type: visitType,
          departure_time: start,
          return_time: end,
          employee_id: employeeId,
          lead_id: customer?.id,
          purpose: customer ? purpose ?? purposes.fallback ?? undefined : undefined,
          ...Object.fromEntries(Object.entries(headcount).map(([k, v]) => [k, v ?? undefined])),
        });
        if (stageChange.lead_status) {
          saved = await api.meetings.updateOutdoorLog(saved.id, stageChange);
        }
      }
      const who = customer?.name ?? TYPE_META[visitType]?.label ?? "Meeting";
      onSaved(`${isEdit ? "Updated" : "Saved"}: ${who}, ${saved.departure_time}–${saved.return_time}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the meeting.");
    } finally {
      setSaving(false);
    }
  };

  // Cancel keeps the meeting on the list (out of the report); restore brings it back
  const setCancelled = async (cancel: boolean) => {
    if (target.kind !== "edit") return;
    setSaving(true);
    setError(null);
    try {
      await api.meetings.updateOutdoorLog(
        target.log.id,
        cancel ? { status: "cancelled", cancel_reason: cancelReason } : { status: "completed" }
      );
      const who = customer?.name ?? TYPE_META[visitType]?.label ?? "Meeting";
      onSaved(cancel ? `Cancelled: ${who}` : `Restored: ${who}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update the meeting.");
      setSaving(false);
    }
  };

  const remove = async () => {
    if (target.kind !== "edit") return;
    if (!window.confirm("Delete this meeting?")) return;
    setSaving(true);
    try {
      await api.meetings.deleteOutdoorLog(target.log.id);
      onSaved("Meeting deleted.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the meeting.");
      setSaving(false);
    }
  };

  const isCancelled = target.kind === "edit" && target.log.status === "cancelled";
  const readOnly = locked || isCancelled;
  const title = isCancelled
    ? "Cancelled meeting"
    : isEdit
    ? "Edit meeting"
    : target.kind === "customer"
    ? `${target.visitType === "indoor" ? "Indoor" : "Outdoor"} meeting`
    : TYPE_META[target.visitType].label;

  return (
    <Modal isOpen onClose={onClose} title={title} maxWidth="max-w-md">
      <div className="space-y-4">
        {customer && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">{customer.name}</span>
              {customer.onboarded ? (
                <span className="shrink-0 rounded-full border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                  Onboarded
                </span>
              ) : (
                customer.status && (
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase",
                      STAGE_CHIP[customer.status] ?? "bg-slate-100 text-slate-700 border-slate-300"
                    )}
                  >
                    {customer.status}
                  </span>
                )
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
              {customer.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3 w-3" />
                  {customer.phone}
                </span>
              )}
              {customer.source && <span>{SOURCE_LABEL[customer.source] ?? customer.source}</span>}
            </div>
          </div>
        )}

        {/* Type */}
        <div className={cn("grid gap-2", typeChoices.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
          {typeChoices.map((t) => {
            const Icon = t.icon;
            const on = visitType === t.key;
            return (
              <button
                key={t.key}
                type="button"
                disabled={readOnly}
                onClick={() => pickType(t.key)}
                className={cn(
                  "flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-bold transition-colors cursor-pointer",
                  on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white text-slate-700"
                )}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* When */}
        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Date</span>
            <input
              type="date"
              value={date}
              disabled={readOnly}
              onChange={(e) => setDate(e.target.value)}
              className={selectCls}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Start</span>
              <select
                value={start}
                disabled={readOnly}
                onChange={(e) => {
                  const next = e.target.value;
                  const len = duration > 0 ? duration : 30;
                  setStart(next);
                  setEnd(plusMinutes(next, len));
                }}
                className={selectCls}
              >
                <option value="" disabled>
                  Select
                </option>
                {timeOptionsWith(start).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              {/* duration sits above the box: on a computer the open time list covers whatever is below it */}
              <span className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">End</span>
                <span className="truncate text-[11px] font-semibold text-slate-500">
                  Duration <span className="text-emerald-700">{durationLabel(duration)}</span>
                </span>
              </span>
              <select value={end} disabled={readOnly} onChange={(e) => setEnd(e.target.value)} className={selectCls}>
                <option value="" disabled>
                  Select
                </option>
                {timeOptionsWith(end).map((t) => (
                  <option key={t} value={t} disabled={startMin !== null && (toMinutes(t) ?? 0) <= startMin}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Purpose: indoor onboarded EMI / TB / New Share; outdoor Visit (+ Payment Collection if onboarded) */}
        {purposes.choices.length > 0 && (
          <div>
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Purpose</span>
            <div className={cn("grid gap-2", purposes.choices.length === 3 ? "grid-cols-3" : purposes.choices.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
              {purposes.choices.map((p) => {
                const on = (purpose ?? purposes.fallback) === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    disabled={readOnly || purposes.choices.length === 1}
                    onClick={() => setPurpose(on && !purposes.fallback ? null : p.key)}
                    className={cn(
                      "rounded-xl border px-2 py-2 text-center transition-colors cursor-pointer",
                      on ? "border-indigo-700 bg-indigo-700 text-white" : "border-slate-300 bg-white text-slate-800"
                    )}
                  >
                    <span className="block text-sm font-bold">{p.label}</span>
                    <span className={cn("block text-[10px] leading-tight", on ? "text-indigo-100" : "text-slate-500")}>
                      {p.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Indoor: who came */}
        {indoor && (
          <div>
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Who came</span>
            <CountStepper
              rows={[
                { key: "client_count", label: "Clients" },
                { key: "guest_count", label: "Guests", hint: "Came with them" },
              ]}
              values={counts}
              disabled={readOnly}
              onChange={(k, n) => setCounts((c) => ({ ...c, [k]: n }))}
            />
          </div>
        )}

        {/* Additional: extras and stage */}
        {(indoor || (customer && !customer.onboarded)) && (
          <div className="rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <span>More options</span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", showMore && "rotate-180")} />
            </button>
            {showMore && (
              <div className="space-y-3 border-t border-slate-100 p-3">
                {indoor && (
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Came beyond what was given above
                    </span>
                    <CountStepper
                      rows={[
                        { key: "extra_client_count", label: "Extra clients" },
                        { key: "extra_guest_count", label: "Extra guests" },
                      ]}
                      values={counts}
                      disabled={readOnly}
                      onChange={(k, n) => setCounts((c) => ({ ...c, [k]: n }))}
                    />
                  </div>
                )}
                {customer && !customer.onboarded && (
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-slate-600">Customer stage after the meeting</span>
                    <div className="grid grid-cols-5 gap-1.5">
                      {ALL_STAGES.map((s) => {
                        const on = stage === s.key;
                        return (
                          <button
                            key={s.key}
                            type="button"
                            disabled={readOnly}
                            onClick={() => setStage(s.key)}
                            className={cn(
                              "h-10 rounded-lg border text-xs font-extrabold transition-colors cursor-pointer",
                              on ? "border-slate-900 bg-slate-900 text-white" : s.chip
                            )}
                          >
                            {s.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {isCancelled && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
            <Ban className="h-4 w-4 shrink-0 text-rose-600" />
            <span className="min-w-0 flex-1 text-xs font-semibold text-rose-800">
              Cancelled{target.kind === "edit" && target.log.cancel_reason ? ` · ${target.log.cancel_reason}` : ""}. Not counted in the report.
            </span>
            {!locked && (
              <Button size="sm" variant="outline" onClick={() => setCancelled(false)} disabled={saving}>
                <RotateCcw className="mr-1 h-3.5 w-3.5" />
                Restore
              </Button>
            )}
          </div>
        )}

        {isEdit && !isCancelled && !locked && cancelling && (
          <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-rose-800">Why cancelled?</span>
            <select value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={selectCls}>
              {CANCEL_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setCancelling(false)} disabled={saving}>
                Keep meeting
              </Button>
              <Button size="sm" variant="danger" onClick={() => setCancelled(true)} loading={saving}>
                Cancel meeting
              </Button>
            </div>
          </div>
        )}

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}

        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex items-center gap-2 border-t border-slate-100 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:-mb-6 sm:px-6">
          {isEdit && !locked && !isCancelled && !cancelling && (
            <Button variant="outline" size="sm" onClick={() => setCancelling(true)} disabled={saving} className="border-rose-300 text-rose-700">
              <Ban className="mr-1 h-4 w-4" />
              Cancel meeting
            </Button>
          )}
          {isEdit && !locked && canDelete && (
            <Button variant="ghost" size="sm" onClick={remove} disabled={saving} className="px-2 text-slate-500" title="Delete (entered by mistake)">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
            Close
          </Button>
          {!locked && !isCancelled && (
            <Button
              size="sm"
              onClick={save}
              loading={saving}
              className="bg-emerald-700 px-5 font-bold text-white hover:bg-emerald-800"
            >
              Save
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
