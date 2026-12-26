"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight, Play, Recycle, RefreshCw, UserPlus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn, formatReadableDate } from "@/lib/utils";
import { TargetScopePicker, type TargetScope } from "@/components/settings/target-scope-picker";
import type { User } from "@/types";
import type { ExchangeKind, LeadExchangeSummary } from "@/types/lead-exchange";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

const KIND: Record<ExchangeKind, { label: string; cls: string }> = {
  team: { label: "Team", cls: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  company: { label: "Company", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  ni: { label: "NI 30 days", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  junk: { label: "Junk · auto", cls: "bg-slate-100 text-slate-700 ring-slate-300" },
  junk_admin: { label: "Junk · admin", cls: "bg-slate-100 text-slate-700 ring-slate-300" },
};

function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="truncate text-[10px] font-semibold uppercase text-slate-500">{label}</div>
      <div className="text-lg font-bold tabular-nums text-slate-900">{value}</div>
      {hint && <div className="truncate text-[10px] text-slate-400">{hint}</div>}
    </div>
  );
}

/** Settings → Lead Exchange & Junk: the rules, what moved lately, and giving junk leads out. */
export function LeadExchangeSection({ employees }: { employees: User[] }) {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<LeadExchangeSummary | null>(null);
  const [busy, setBusy] = useState<"run" | "junk" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [scope, setScope] = useState<TargetScope>({ mode: "pick", ids: [] });
  const [count, setCount] = useState("");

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
    setBusy("run");
    setMsg(null);
    try {
      const r = await api.leadExchange.run();
      if (!r.ok) setMsg({ ok: false, text: r.error || "Run failed." });
      else {
        const x = r.exchange;
        const moved = (x?.team ?? 0) + (x?.company ?? 0);
        setMsg({
          ok: true,
          text: `Done: ${moved} lead${moved === 1 ? "" : "s"} exchanged, ${r.junk_marked ?? 0} marked junk, ${r.junk_given ?? 0} junk given to new joiners.`,
        });
      }
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Run failed." });
    } finally {
      setBusy(null);
    }
  };

  const ids = scope.mode === "pick" ? scope.ids : employees.filter((e) => e.is_active).map((e) => e.id);
  const giveJunk = async () => {
    if (ids.length === 0) return setMsg({ ok: false, text: "Pick at least one employee." });
    const n = count ? parseInt(count, 10) : undefined;
    setBusy("junk");
    setMsg(null);
    try {
      const r = await api.leadExchange.assignJunk(ids, n && n > 0 ? n : undefined);
      setMsg({ ok: true, text: r.given ? `${r.given} junk lead${r.given === 1 ? "" : "s"} given out.` : "No junk leads to give right now." });
      setCount("");
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not give junk leads." });
    } finally {
      setBusy(null);
    }
  };

  const rules = data?.rules;
  const sales = employees.filter((e) => ["employee", "tl", "co"].includes(e.role));

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
              Lead Exchange &amp; Junk
            </CardTitle>
            <p className="mt-0.5 text-xs text-slate-500">
              New Assignment leads not dialed in time move to someone else; worn-out leads go to new joiners.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runNow}
              disabled={busy !== null}
              className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white disabled:opacity-50 sm:flex-none cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> {busy === "run" ? "Running…" : "Run now"}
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
                <b className="text-slate-800">Exchange:</b> a New Assignment lead not dialed within {rules.dial_hours} hours
                (any dial counts, NR too) goes to the best performer in the holder&apos;s team; after {rules.team_days} days
                to anyone in the company. People who had it are skipped; anyone with {rules.max_pending}+ undialed New
                Assignment leads is skipped.
              </li>
              <li>
                <b className="text-slate-800">Performance:</b> connect rate + HP/P rate over the last 30 days.
              </li>
              <li>
                <b className="text-slate-800">NI Exchange:</b> an NI lead stays {rules.ni_days} days with its holder. If it
                is still not HP / P, it goes to the best performer in the company who has not had it, as FUP, with{" "}
                {rules.ni_days} days again (up to {rules.ni_per_day} a person a day).
              </li>
              <li>
                <b className="text-slate-800">Junk:</b> NI from {rules.junk_ni_people} different employees (or nobody new is
                left to try it). Given to new joiners (first {rules.new_joiner_days} days) automatically, up to {rules.junk_per_day} a day
                each, as FUP. Checked every few minutes.
              </li>
            </ul>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <Tile label="Waiting for dial" value={data?.waiting_for_dial ?? 0} hint="New Assignment" />
            <Tile label="Moved in team" value={data?.exchanged_team ?? 0} hint="last 7 days" />
            <Tile label="Moved company-wide" value={data?.exchanged_company ?? 0} hint="last 7 days" />
            <Tile label="NI moved" value={data?.exchanged_ni ?? 0} hint="last 7 days" />
            <Tile label="Junk waiting" value={data?.junk_pool ?? 0} hint="not given yet" />
            <Tile label="Junk given" value={data?.junk_given ?? 0} hint="last 7 days" />
          </div>

          {data?.last_run && (
            <p className="text-[11px] text-slate-500">
              Last run {timeFmt.format(new Date(data.last_run.ran_at))}
              {data.last_run.ok ? "" : ` · failed: ${data.last_run.error}`}
            </p>
          )}

          {msg && (
            <p className={cn("rounded-lg px-3 py-2 font-semibold", msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
              {msg.text}
            </p>
          )}

          {/* New joiners */}
          <section className="space-y-1.5">
            <h4 className="flex items-center gap-1.5 font-bold text-slate-800">
              <UserPlus className="h-3.5 w-3.5 text-emerald-600" /> New joiners ({data?.new_joiners.length ?? 0})
            </h4>
            {data && data.new_joiners.length === 0 ? (
              <p className="text-slate-500">
                No new joiners. Junk leads wait until someone joins, or give them out below.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {data?.new_joiners.map((u) => (
                  <span key={u.id} className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    {u.full_name} · joined {formatReadableDate(u.joined)} · {u.junk_received} junk
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Give junk by hand */}
          <section className="space-y-2 rounded-xl border border-slate-200 p-3">
            <h4 className="flex items-center gap-1.5 font-bold text-slate-800">
              <Recycle className="h-3.5 w-3.5 text-slate-600" /> Give junk leads
            </h4>
            <TargetScopePicker employees={sales} value={scope} onChange={setScope} />
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] font-semibold text-slate-600">How many (empty = all waiting)</span>
                <input
                  type="number"
                  min="1"
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                  placeholder={String(data?.junk_pool ?? 0)}
                  className="h-9 w-36 rounded-lg border border-slate-300 px-2 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </label>
              <button
                type="button"
                onClick={giveJunk}
                disabled={busy !== null || !data?.junk_pool}
                className="h-9 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {busy === "junk" ? "Giving…" : `Give to ${ids.length} employee${ids.length === 1 ? "" : "s"}`}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">Shared out evenly. Each lead starts again as FUP with its new owner.</p>
          </section>

          {/* Recent moves */}
          <section className="space-y-1.5">
            <h4 className="font-bold text-slate-800">Latest moves</h4>
            {!data || data.recent.length === 0 ? (
              <p className="text-slate-500">Nothing moved yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                {data.recent.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
                    <span className="w-24 shrink-0 text-[11px] text-slate-500">{r.at ? timeFmt.format(new Date(r.at)) : ""}</span>
                    <span className="min-w-0 truncate font-semibold text-slate-900">{r.lead_name || r.lead_phone}</span>
                    <span className="flex min-w-0 items-center gap-1 text-slate-600">
                      {r.from_name || "—"} <ArrowRight className="h-3 w-3 shrink-0" /> {r.to_name || "—"}
                    </span>
                    <span className={cn("ml-auto rounded-full px-2 py-px text-[10px] font-bold ring-1", KIND[r.kind]?.cls)}>
                      {KIND[r.kind]?.label ?? r.kind}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </CardContent>
    </Card>
  );
}
