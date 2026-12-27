"use client";

import { useState } from "react";
import { AlertTriangle, FileSignature, Loader2, RotateCw } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn, formatReadableDate } from "@/lib/utils";
import type { LeadOnboardResponse, WorkflowLead } from "@/types";

/** The portal took the deed request (HTTP 2xx) */
export const deedSent = (lead: WorkflowLead) => !!lead.deed_request_response?.startsWith("HTTP 2");

/**
 * Deed Request for an onboarded customer whose booking is done: asks the CR portal
 * (no popup; an optional note opens in place). Sent once; a failed send can go again.
 */
export function DeedRequestButton({
  lead,
  canAct,
  onDone,
  compact,
}: {
  lead: WorkflowLead;
  /** the customer's executive, or an admin */
  canAct: boolean;
  onDone: (res: LeadOnboardResponse) => void;
  /** table cell: smaller */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.leadWorkflow.requestDeed(lead.id, note.trim() || undefined);
      setOpen(false);
      onDone(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const size = compact ? "px-2.5 py-1 text-[11px] rounded-lg" : "px-3 py-1.5 text-xs rounded-xl";

  // sent: who and when
  if (lead.deed_requested_at && deedSent(lead)) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10.5px] font-bold text-emerald-800"
        title={[lead.deed_requested_by_name && `By ${lead.deed_requested_by_name}`, lead.deed_request_note].filter(Boolean).join(" · ")}
      >
        <FileSignature className="h-3.5 w-3.5 shrink-0" />
        Deed requested · {formatReadableDate(lead.deed_requested_at)}
      </span>
    );
  }

  const failed = !!lead.deed_requested_at;
  if (!canAct) {
    return failed ? (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10.5px] font-bold text-amber-800">
        <AlertTriangle className="h-3.5 w-3.5" /> Deed not sent yet
      </span>
    ) : (
      <span className="text-[11px] text-slate-400">—</span>
    );
  }

  if (open) {
    return (
      <div className={cn("space-y-1.5", compact ? "w-56" : "w-full")}>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="Note for the CR team (optional): plot, project, booking details"
          className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
        />
        {error && <p className="rounded-lg bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">{error}</p>}
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className={cn("flex-1 border border-slate-300 bg-white font-bold text-slate-700 cursor-pointer", size)}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={send}
            disabled={busy}
            className={cn("inline-flex flex-1 items-center justify-center gap-1 bg-indigo-700 font-bold text-white disabled:opacity-50 cursor-pointer", size)}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busy ? "Sending…" : "Send to CR"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {failed && (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-700" title={lead.deed_request_response || ""}>
          <AlertTriangle className="h-3.5 w-3.5" /> Not sent
        </span>
      )}
      <button
        type="button"
        onClick={() => (failed ? send() : setOpen(true))}
        disabled={busy}
        className={cn("inline-flex items-center gap-1 bg-indigo-50 font-bold text-indigo-800 border border-indigo-200 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer", size)}
        title={failed ? "Send the deed request to the CR portal again" : "Booking done? Ask the CR portal for the deed"}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : failed ? <RotateCw className="h-3.5 w-3.5" /> : <FileSignature className="h-3.5 w-3.5" />}
        {busy ? "Sending…" : failed ? "Send again" : "Deed Request"}
      </button>
      {error && <span className="text-[11px] font-semibold text-rose-700">{error}</span>}
    </div>
  );
}
