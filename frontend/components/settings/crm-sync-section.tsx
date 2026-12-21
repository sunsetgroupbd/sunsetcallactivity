"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Inbox, RefreshCw } from "lucide-react";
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
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState<CrmSyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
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
          Leads in the CRM&apos;s New Assignment stage go to the employee whose Employee ID is the lead&apos;s SR Job ID.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</div>}

        {status && !status.configured ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Not connected. Add <span className="font-mono">SUNSET_CRM_JOB_ID</span> and{" "}
            <span className="font-mono">SUNSET_CRM_PASSWORD</span> to the server&apos;s .env and restart the backend.
          </div>
        ) : status ? (
          <>
            <div className="text-xs text-slate-600">
              Automatic sync: {status.every_minutes > 0 ? `every ${status.every_minutes} min` : "off"}
            </div>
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
