"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Inbox, KeyRound, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { CrmSyncResult, CrmSyncStatus } from "@/types/crm-assignment";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** Settings → CRM New Assignment: when the server last pulled leads, and leads it could not match. */
export function CrmSyncSection() {
  const { isAdmin, canDelete } = useAuth();
  const [status, setStatus] = useState<CrmSyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState("");
  const [savingToken, setSavingToken] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.crmAssignments.status());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load the CRM sync status.");
    }
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const syncNow = async () => {
    setSyncing(true);
    setError(null);
    try {
      const out = await api.crmAssignments.syncNow();
      setStatus((s) => (s ? { ...s, last: out } : s));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  const connect = async () => {
    if (!token.trim()) return;
    setSavingToken(true);
    setError(null);
    try {
      const out = await api.crmAssignments.saveToken(token.trim());
      setToken("");
      setTokenOpen(false);
      setStatus((s) => (s ? { ...s, configured: true, connected_by: "settings", last: out } : s));
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the token.");
    } finally {
      setSavingToken(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect the CRM? New Assignment leads stop coming until a token is saved again.")) return;
    setError(null);
    try {
      await api.crmAssignments.removeToken();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove the token.");
    }
  };

  // Paste box for the CRM bearer token (full admin only); the saved token is never shown
  const tokenForm = (
    <div className="space-y-2">
      <input
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="Paste the CRM token"
        autoComplete="off"
        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={connect}
          disabled={savingToken || !token.trim()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <KeyRound className="h-3.5 w-3.5" />
          {savingToken ? "Checking…" : "Save & connect"}
        </button>
        {status?.configured && (
          <button
            type="button"
            onClick={() => {
              setTokenOpen(false);
              setToken("");
            }}
            className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
        )}
      </div>
      <p className="text-[11px] text-slate-500">The CRM checks the token first. It is kept on the server and never shown again.</p>
    </div>
  );

  const last: CrmSyncResult | null = status?.last ?? null;
  const unmatched = last?.unmatched ?? [];

  return (
    <Card id="crm-sync">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Inbox className="h-4 w-4 text-rose-600" />
            CRM New Assignment
          </CardTitle>
          <button
            type="button"
            onClick={syncNow}
            disabled={syncing || !status?.configured}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Leads the CRM assigns go to the employee whose Employee ID is the lead&apos;s SR Job ID: New Assignment leads
          and every other assigned lead (FB, Fair, Personal, Reference, Cold).
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</div>}

        {status && !status.configured ? (
          <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <div className="text-xs font-semibold text-amber-900">Not connected to the CRM.</div>
            {canDelete ? tokenForm : <div className="text-xs text-amber-800">Ask the administrator to connect it.</div>}
          </div>
        ) : status ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="font-semibold text-emerald-700">Connected</span>
              <span>Automatic sync: {status.every_minutes > 0 ? `every ${status.every_minutes} min` : "off"}</span>
              {canDelete && status.connected_by === "settings" && !tokenOpen && (
                <span className="flex gap-3">
                  <button type="button" onClick={() => setTokenOpen(true)} className="font-semibold text-slate-700 underline">
                    Change token
                  </button>
                  <button type="button" onClick={disconnect} className="font-semibold text-rose-700 underline">
                    Disconnect
                  </button>
                </span>
              )}
            </div>
            {tokenOpen && tokenForm}
            {!last ? (
              <div className="text-xs text-slate-400">No sync yet since the server started.</div>
            ) : last.ok ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Last sync {last.synced_at ? timeFmt.format(new Date(last.synced_at)) : ""}
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
                  {[
                    { label: "In CRM", value: last.received ?? 0 },
                    { label: "New", value: last.created ?? 0 },
                    { label: "Updated", value: last.updated ?? 0 },
                    { label: "Unmatched", value: unmatched.length },
                  ].map((t) => (
                    <div key={t.label} className="min-w-0 rounded-lg bg-white py-1.5 ring-1 ring-slate-100">
                      <div className="text-sm font-bold tabular-nums text-slate-900">{t.value}</div>
                      <div className="truncate px-1 text-[10px] font-semibold uppercase text-slate-500">{t.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                Last sync failed{last.synced_at ? ` (${timeFmt.format(new Date(last.synced_at))})` : ""}: {last.error}
              </div>
            )}

            {last?.ok && (last.assigned || last.assigned_error) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="text-xs font-bold text-slate-800">All assigned leads (FB, Fair, Personal, Reference, Cold)</div>
                {last.assigned_error ? (
                  <p className="mt-1 text-xs text-rose-700">{last.assigned_error}</p>
                ) : last.assigned ? (
                  <>
                    <div className="mt-2 grid grid-cols-3 gap-1.5 text-center sm:grid-cols-5">
                      {[
                        { label: "Checked", value: last.assigned.received ?? 0 },
                        { label: "Added", value: last.assigned.created ?? 0 },
                        { label: "Linked", value: last.assigned.linked ?? 0 },
                        { label: "Moved", value: last.assigned.moved ?? 0 },
                        { label: "Hidden", value: last.assigned.hidden ?? 0 },
                      ].map((t) => (
                        <div key={t.label} className="min-w-0 rounded-lg bg-white py-1.5 ring-1 ring-slate-100">
                          <div className="text-sm font-bold tabular-nums text-slate-900">{t.value}</div>
                          <div className="truncate px-1 text-[10px] font-semibold uppercase text-slate-500">{t.label}</div>
                        </div>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Linked = the employee had already typed in this number. Hidden = deleted, junked or unassigned in the CRM.
                      {(last.assigned.unmatched?.length ?? 0) > 0 &&
                        ` ${last.assigned.unmatched!.length} lead(s) have no matching employee.`}
                    </p>
                    {(last.assigned.unknown_sources?.length ?? 0) > 0 && (
                      <p className="mt-1 text-[11px] text-amber-800">
                        Saved as Cold leads (source name not known): {last.assigned.unknown_sources!.join(", ")}
                      </p>
                    )}
                  </>
                ) : null}
              </div>
            )}

            {unmatched.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                  <AlertTriangle className="h-4 w-4" />
                  Leads with no matching employee ({unmatched.length})
                </div>
                <p className="mt-0.5 text-[11px] text-amber-800">
                  Not on anyone&apos;s Call page yet. Fix the SR in the CRM or the Employee ID here; the next sync picks them up.
                </p>
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                  {unmatched.map((u, i) => (
                    <li key={`${u.lead_code}-${i}`} className="flex flex-wrap gap-x-3 text-xs text-slate-700">
                      <span className="font-mono font-semibold">{u.lead_code || "—"}</span>
                      <span>{u.job_id ? `Job ID ${u.job_id}` : "No SR assigned"}</span>
                      {u.sr_name && <span className="text-slate-500">{u.sr_name}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
