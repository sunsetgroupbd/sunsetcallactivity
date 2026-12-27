"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Play, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { ExchangeMoves, ExchangeTile, exchangeTimeFmt } from "@/components/leads/exchange-ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import type { LeadExchangeSummary } from "@/types/lead-exchange";

/** Settings → Lead Exchange: the rules and what moved lately. Junk leads have their own page (/junk-leads). */
export function LeadExchangeSection() {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<LeadExchangeSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.leadExchange.summary(7));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not load Lead Exchange." });
    }
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const runNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.leadExchange.run();
      if (!r.ok) setMsg({ ok: false, text: r.error || "Run failed." });
      else {
        const x = r.exchange;
        const moved = (x?.team ?? 0) + (x?.company ?? 0) + (r.ni_exchange?.moved ?? 0);
        setMsg({
          ok: true,
          text: `Done: ${moved} lead${moved === 1 ? "" : "s"} exchanged, ${r.junk_marked ?? 0} marked junk, ${r.junk_given ?? 0} junk given to new joiners.`,
        });
      }
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Run failed." });
    } finally {
      setBusy(false);
    }
  };

  const rules = data?.rules;
  const moves = data?.recent.filter((r) => r.kind !== "junk" && r.kind !== "junk_admin") ?? [];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
              Lead Exchange
            </CardTitle>
            <p className="mt-0.5 text-xs text-slate-500">
              New Assignment leads not dialed in time, and leads NI for too long, move to someone else.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runNow}
              disabled={busy}
              className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white disabled:opacity-50 sm:flex-none cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> {busy ? "Running…" : "Run now"}
            </button>
            <button
              type="button"
              onClick={load}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-4 text-xs">
          {rules && (
            <ul className="space-y-1 rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
              <li>
                <b className="text-slate-800">Exchange:</b> a New Assignment lead not dialed within {rules.dial_hours} hours ({rules.next_dial_hours} hours for each holder after a move)
                (any dial counts, NR too) goes to the best performer in the holder&apos;s team; after {rules.team_days} days
                to anyone in the company. People who had it are skipped; anyone with {rules.max_pending}+ undialed New
                Assignment leads is skipped.
              </li>
              <li>
                <b className="text-slate-800">Performance</b> (last 30 days): HP/P rate 40%, meetings done with a lead 30%, leads
                onboarded 20%, dials against the daily target 10%. Under 50 dials: the team&apos;s average.
              </li>
              <li>
                <b className="text-slate-800">NI Exchange:</b> {rules.ni_hours} hours after the holder marks a lead NI, it
                goes to the best performer in their team who has not had it, as FUP. If they mark it NI too, it moves
                again {rules.ni_hours} hours later. Nobody new left in the team: anyone in the company (up to{" "}
                {rules.ni_per_day} a person a day).
              </li>
              <li>
                <b className="text-slate-800">Junk:</b> NI from {rules.junk_ni_people} different employees. See{" "}
                <Link href="/junk-leads" className="font-bold text-emerald-700 underline">
                  Junk Leads
                </Link>
                .
              </li>
            </ul>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ExchangeTile label="Waiting for dial" value={data?.waiting_for_dial ?? 0} hint="New Assignment" />
            <ExchangeTile label="Moved in team" value={data?.exchanged_team ?? 0} hint="last 7 days" />
            <ExchangeTile label="Moved company-wide" value={data?.exchanged_company ?? 0} hint="last 7 days" />
            <ExchangeTile label="NI moved" value={data?.exchanged_ni ?? 0} hint="last 7 days" />
          </div>

          {data?.last_run && (
            <p className="text-[11px] text-slate-500">
              Last run {exchangeTimeFmt.format(new Date(data.last_run.ran_at))}
              {data.last_run.ok ? "" : ` · failed: ${data.last_run.error}`}
            </p>
          )}

          {msg && (
            <p className={cn("rounded-lg px-3 py-2 font-semibold", msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
              {msg.text}
            </p>
          )}

          {/* Recent moves */}
          <section className="space-y-1.5">
            <h4 className="font-bold text-slate-800">Latest moves</h4>
            <ExchangeMoves rows={moves} />
          </section>
        </div>
      </CardContent>
    </Card>
  );
}
