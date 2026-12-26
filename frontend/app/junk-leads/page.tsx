"use client";

import { useCallback, useEffect, useState } from "react";
import { Recycle, RefreshCw, ShieldAlert, UserPlus } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from "@/components/ui";
import { TargetScopePicker, type TargetScope } from "@/components/settings/target-scope-picker";
import { ExchangeMoves, ExchangeTile, exchangeTimeFmt } from "@/components/leads/exchange-ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { cn, formatReadableDate } from "@/lib/utils";
import type { User } from "@/types";
import type { JunkLeadsResponse, LeadExchangeSummary } from "@/types/lead-exchange";

const TITLE = "Junk Leads";
const SUBTITLE = "Leads others could not convert, for new joiners";

export default function JunkLeadsPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);
  const [summary, setSummary] = useState<LeadExchangeSummary | null>(null);
  const [junk, setJunk] = useState<JunkLeadsResponse | null>(null);
  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [scope, setScope] = useState<TargetScope>({ mode: "pick", ids: [] });
  const [count, setCount] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, j, e] = await Promise.all([
        api.leadExchange.summary(7),
        api.leadExchange.junk(),
        api.employees.list({ is_active: true, limit: 500 }),
      ]);
      setSummary(s);
      setJunk(j);
      setEmployees(Array.isArray(e) ? e : []);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not load junk leads." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  if (authLoading || !user) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <Skeleton className="h-96 w-full" />
      </DashboardLayout>
    );
  }

  if (!canAccess) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <div className="mx-auto max-w-md py-16 text-center">
          <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-rose-600" />
          <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
          <p className="text-sm text-slate-600">Only Administrators and Sub-Administrators can view junk leads.</p>
        </div>
      </DashboardLayout>
    );
  }

  const sales = employees.filter((e) => ["employee", "tl", "co"].includes(e.role));
  const ids = scope.mode === "pick" ? scope.ids : sales.map((e) => e.id);
  const pool = summary?.junk_pool ?? 0;
  const rules = summary?.rules;

  const giveJunk = async () => {
    if (ids.length === 0) return setMsg({ ok: false, text: "Pick at least one employee." });
    const n = count ? parseInt(count, 10) : undefined;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.leadExchange.assignJunk(ids, n && n > 0 ? n : undefined);
      setMsg({ ok: true, text: r.given ? `${r.given} junk lead${r.given === 1 ? "" : "s"} given out.` : "No junk leads to give right now." });
      setCount("");
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Could not give junk leads." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4 text-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          {rules ? (
            <p className="max-w-3xl rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
              <b className="text-slate-800">Junk:</b> a lead becomes junk when {rules.junk_ni_people} different employees
              mark it NI, or NI Exchange finds nobody new to try it. Junk goes to new joiners (first{" "}
              {rules.new_joiner_days} days) automatically, up to {rules.junk_per_day} a day each, or to the people you pick
              below. Each one starts again as FUP with its new owner and is never junked again.
            </p>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 font-bold text-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Refresh
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:max-w-xl">
          <ExchangeTile label="Junk waiting" value={pool} hint="not given yet" />
          <ExchangeTile label="Junk given" value={summary?.junk_given ?? 0} hint="last 7 days" />
          <ExchangeTile label="New joiners" value={summary?.new_joiners.length ?? 0} hint={`first ${rules?.new_joiner_days ?? 30} days`} />
        </div>

        {msg && (
          <p className={cn("rounded-lg px-3 py-2 font-semibold", msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
            {msg.text}
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Recycle className="h-4 w-4 text-slate-600" /> Give junk leads
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <TargetScopePicker employees={sales} value={scope} onChange={setScope} />
                <div className="flex flex-wrap items-end gap-2">
                  <label className="space-y-1">
                    <span className="block text-[11px] font-semibold text-slate-600">How many (empty = all waiting)</span>
                    <input
                      type="number"
                      min="1"
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                      placeholder={String(pool)}
                      className="h-9 w-36 rounded-lg border border-slate-300 px-2 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={giveJunk}
                    disabled={busy || !pool}
                    className="h-9 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? "Giving…" : `Give to ${ids.length} employee${ids.length === 1 ? "" : "s"}`}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">Shared out evenly. Each lead starts again as FUP with its new owner.</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-emerald-600" /> New joiners ({summary?.new_joiners.length ?? 0})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {!summary || summary.new_joiners.length === 0 ? (
                <p className="text-slate-500">No new joiners. Junk leads wait until someone joins, or give them out by hand.</p>
              ) : (
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                  {summary.new_joiners.map((u) => (
                    <li key={u.id} className="flex items-center gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{u.full_name}</span>
                      <span className="text-[11px] text-slate-500">joined {formatReadableDate(u.joined)}</span>
                      <span className="rounded-full bg-emerald-50 px-2 py-px text-[10px] font-bold text-emerald-800 ring-1 ring-emerald-200">
                        {u.junk_received} junk
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Waiting to be given ({pool})</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !junk ? (
              <Skeleton className="h-32 w-full" />
            ) : !junk || junk.waiting.length === 0 ? (
              <p className="text-slate-500">No junk leads waiting.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[560px] text-left">
                  <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Lead</th>
                      <th className="px-3 py-2">Last holder</th>
                      <th className="px-3 py-2 text-right">Dials</th>
                      <th className="px-3 py-2 text-right">Moved</th>
                      <th className="px-3 py-2">Junk since</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {junk.waiting.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{l.name || l.phone}</div>
                          {l.name && <div className="text-[11px] text-slate-500">{l.phone}</div>}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{l.holder_name || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.total_calls}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.exchange_count}</td>
                        <td className="px-3 py-2 text-slate-600">{l.junk_at ? exchangeTimeFmt.format(new Date(l.junk_at)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pool > junk.waiting.length && (
                  <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">
                    Showing the oldest {junk.waiting.length} of {pool}.
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Latest given</CardTitle>
          </CardHeader>
          <CardContent>
            <ExchangeMoves rows={junk?.given ?? []} empty="No junk leads given yet." />
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
