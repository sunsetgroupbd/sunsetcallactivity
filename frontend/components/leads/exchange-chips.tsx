"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, Recycle, Timer } from "lucide-react";
import { cn } from "@/lib/utils";

const DIAL_HOURS = 14; // first holder
const NEXT_DIAL_HOURS = 24; // after the lead was exchanged

type ExchangeLead = {
  source: string;
  last_called_at?: string | null;
  exchange_assigned_at?: string | null;
  exchange_count?: number;
  junk_at?: string | null;
};

const dialHours = (lead: ExchangeLead) => (lead.exchange_count ? NEXT_DIAL_HOURS : DIAL_HOURS);

/** Hours left to dial a New Assignment lead before Lead Exchange moves it; null when not running. */
function hoursLeft(lead: ExchangeLead, now: number): number | null {
  if (lead.source !== "new_assignment" || !lead.exchange_assigned_at) return null;
  const got = new Date(lead.exchange_assigned_at).getTime();
  if (lead.last_called_at && new Date(lead.last_called_at).getTime() >= got) return null; // dialed
  return (got + dialHours(lead) * 3600_000 - now) / 3600_000;
}

function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Lead card chips: time left to dial, moved by Lead Exchange, junk lead. */
export function ExchangeChips({ lead }: { lead: ExchangeLead }) {
  const now = useNow();
  const left = hoursLeft(lead, now);
  return (
    <>
      {left !== null && (
        <span
          className={cn(
            "flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap",
            left <= 4 ? "border-rose-300 bg-rose-50 text-rose-700" : "border-sky-200 bg-sky-50 text-sky-800"
          )}
          title={`Dial within ${dialHours(lead)} hours of getting it, or it moves to someone else`}
        >
          <Timer className="h-3 w-3" />
          {left <= 0 ? "Moving soon" : left < 1 ? `${Math.max(1, Math.round(left * 60))}m left` : `${Math.floor(left)}h left`}
        </span>
      )}
      {(lead.exchange_count ?? 0) > 0 && (
        <span
          className="flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800 whitespace-nowrap"
          title="Came by Lead Exchange: the earlier holder did not dial it in time"
        >
          <ArrowLeftRight className="h-3 w-3" />
          Exchanged{(lead.exchange_count ?? 0) > 1 ? ` ×${lead.exchange_count}` : ""}
        </span>
      )}
      {lead.junk_at && (
        <span
          className="flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap"
          title="Junk lead: dialed 100+ times by 20+ people and was NI. A fresh try."
        >
          <Recycle className="h-3 w-3" />
          Junk
        </span>
      )}
    </>
  );
}
