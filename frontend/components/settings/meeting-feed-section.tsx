"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Check, Copy, KeyRound } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, Modal } from "@/components/ui";
import { api, ApiError, API_BASE_URL, type MeetingFeedStatus } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } catch {
          /* the text is on screen to copy by hand */
        }
      }}
      className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 cursor-pointer"
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

/** Settings → CRM Meeting Feed: the URL and API key the CRM uses to read all meetings. */
export function MeetingFeedSection() {
  const { isAdmin, canDelete } = useAuth();
  const [status, setStatus] = useState<MeetingFeedStatus | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"new" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `${API_BASE_URL}/integrations/meetings`;

  const load = useCallback(async () => {
    try {
      setStatus(await api.meetingFeed.status());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the meeting feed.");
    }
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const run = async (what: "new" | "remove") => {
    setConfirm(null);
    setBusy(true);
    setError(null);
    try {
      if (what === "new") {
        const res = await api.meetingFeed.newKey();
        setNewKey(res.key);
        setStatus(res);
      } else if (what === "remove") {
        await api.meetingFeed.removeKey();
        setNewKey(null);
        await load();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not change the key.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-rose-600" />
          CRM Meeting Feed
        </CardTitle>
        <p className="mt-0.5 text-xs text-slate-500">
          The CRM reads every employee&apos;s meetings from this link with the API key.
        </p>
      </CardHeader>
      <CardContent>
        <div className="space-y-3 text-xs">
          <div>
            <div className="mb-1 font-bold text-slate-700">Endpoint (GET)</div>
            <div className="flex min-w-0 items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-100 px-2.5 py-2 font-mono text-[11px] text-slate-800" title={url}>
                {url}
              </code>
              <CopyButton text={url} />
            </div>
          </div>

          <div>
            <div className="mb-1 font-bold text-slate-700">API key</div>
            {newKey ? (
              <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-2.5">
                <p className="font-semibold text-amber-900">Copy this key now. It will not be shown again.</p>
                <div className="flex min-w-0 items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-2.5 py-2 font-mono text-[11px] text-slate-900">
                    {newKey}
                  </code>
                  <CopyButton text={newKey} />
                </div>
              </div>
            ) : status?.configured ? (
              <p className="flex items-center gap-1.5 text-slate-700">
                <KeyRound className="h-3.5 w-3.5 text-emerald-600" />
                Key ending <b className="font-mono">…{status.hint}</b>
                {status.updated_at && <span className="text-slate-500">· made {timeFmt.format(new Date(status.updated_at))}</span>}
              </p>
            ) : (
              <p className="text-slate-500">No key yet. The CRM cannot read meetings until you make one.</p>
            )}
            <p className="mt-1 text-[11px] text-slate-500">
              Send it in the header <code className="font-mono">X-API-Key</code> (or <code className="font-mono">Authorization: Bearer</code>).
            </p>
          </div>

          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 font-semibold text-rose-700">{error}</p>}

          {canDelete && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => (status?.configured ? setConfirm("new") : run("new"))}
                className="h-9 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {status?.configured ? "Make new key" : "Make key"}
              </button>
              {status?.configured && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm("remove")}
                  className="h-9 rounded-xl border border-rose-300 bg-white px-4 text-xs font-bold text-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  Remove key
                </button>
              )}
            </div>
          )}
        </div>
      </CardContent>

      <Modal
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === "remove" ? "Remove the key?" : "Make a new key?"}
        maxWidth="max-w-sm"
      >
        <div className="space-y-3 p-4 text-sm text-slate-700">
          <p>
            {confirm === "remove"
              ? "The CRM will stop getting meetings until you make a new key."
              : "The old key stops working at once. Give the new key to the CRM developer."}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirm(null)} className="h-10 flex-1 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => confirm && run(confirm)}
              className={`h-10 flex-1 rounded-xl text-sm font-bold text-white cursor-pointer ${confirm === "remove" ? "bg-rose-600" : "bg-emerald-700"}`}
            >
              {confirm === "remove" ? "Remove" : "Make new key"}
            </button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
