"use client";

import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn, getDhakaToday } from "@/lib/utils";
import type { HierarchyImportResult } from "@/types";

const FIELD: Record<string, string> = { group: "Group", role: "Role", reports_to: "Reports To" };

/**
 * Export the hierarchy to CSV (opens in Excel), edit it, import it back. Existing staff
 * only, matched by Username; a blank Group or Reports To is allowed (independent teams).
 * Import shows what would change first; nothing is saved while a row has an error.
 */
export function HierarchyImportExport({ onApplied }: { onApplied: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [result, setResult] = useState<HierarchyImportResult | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const exportCsv = async () => {
    setExporting(true);
    setMessage(null);
    try {
      const { csv } = await api.teams.exportHierarchy();
      const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `hierarchy-${getDhakaToday()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : "Could not export." });
    } finally {
      setExporting(false);
    }
  };

  const check = async (f: File) => {
    setChecking(true);
    setMessage(null);
    setResult(null);
    try {
      const text = await f.text();
      setFile({ name: f.name, text });
      setResult(await api.teams.importHierarchy(text, false));
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : "Could not read the file." });
    } finally {
      setChecking(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const apply = async () => {
    if (!file) return;
    setApplying(true);
    try {
      const res = await api.teams.importHierarchy(file.text, true);
      if (res.applied) {
        setMessage({ ok: true, text: `Saved: ${res.changes.length} staff updated${res.new_groups.length ? `, ${res.new_groups.length} new group(s)` : ""}.` });
        setResult(null);
        setFile(null);
        onApplied();
      } else {
        setResult(res);
      }
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : "Could not save." });
    } finally {
      setApplying(false);
    }
  };

  const close = () => {
    setResult(null);
    setFile(null);
  };

  const nothing = result && result.changes.length === 0 && result.new_groups.length === 0 && result.director_changes.length === 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-800">Import / Export hierarchy</p>
          <p className="text-[11px] text-slate-500">
            Export, change Group / Role / Reports To in Excel, save as CSV, import. Existing staff only (by Username). Blank Group or
            Reports To = an independent team or nobody above.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={exporting}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={checking || applying}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
            Import CSV
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && check(e.target.files[0])}
          />
        </div>
      </div>

      {message && (
        <p className={cn("rounded-lg px-3 py-2 text-xs font-semibold", message.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
          {message.text}
        </p>
      )}

      {result && file && (
        <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/30 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs text-slate-700">
              <b>{file.name}</b> · {result.rows} rows · <b className="text-indigo-800">{result.changes.length} to change</b> · {result.unchanged} same
              {result.errors.length > 0 && <b className="text-rose-700"> · {result.errors.length} error(s)</b>}
            </div>
            <button type="button" onClick={close} className="shrink-0 text-slate-400 hover:text-slate-700 cursor-pointer" title="Close">
              <X className="h-4 w-4" />
            </button>
          </div>

          {result.errors.length > 0 && (
            <div className="rounded-lg border border-rose-200 bg-white">
              <div className="flex items-center gap-1.5 border-b border-rose-100 px-3 py-1.5 text-[11px] font-bold text-rose-700">
                <AlertTriangle className="h-3.5 w-3.5" /> Fix these rows in the file, then import again. Nothing is saved until then.
              </div>
              <ul className="max-h-48 divide-y divide-rose-50 overflow-y-auto text-xs">
                {result.errors.map((e, i) => (
                  <li key={i} className="flex gap-2 px-3 py-1.5">
                    <span className="w-14 shrink-0 font-mono text-slate-500">Row {e.row}</span>
                    <span className="min-w-0 text-rose-800">{e.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(result.new_groups.length > 0 || result.director_changes.length > 0) && (
            <div className="text-xs text-slate-700">
              {result.new_groups.length > 0 && (
                <div>
                  New group(s): <b>{result.new_groups.join(", ")}</b>
                </div>
              )}
              {result.director_changes.map((d) => (
                <div key={d.group}>
                  Director of <b>{d.group}</b>: {d.from || "none"} → <b>{d.to}</b>
                </div>
              ))}
            </div>
          )}

          {result.changes.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white">
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs">
                {result.changes.map((c) => (
                  <li key={c.username} className="px-3 py-1.5">
                    <div className="font-semibold text-slate-900">
                      {c.name} <span className="font-mono text-[10px] font-normal text-slate-500">@{c.username}</span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                      {Object.entries(c.changes).map(([k, v]) => (
                        <span key={k}>
                          {FIELD[k] ?? k}: <span className="text-rose-600 line-through">{v?.[0] || "none"}</span> →{" "}
                          <b className="text-emerald-700">{v?.[1] || "none"}</b>
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {nothing && result.errors.length === 0 && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Everything in the file is already like this. Nothing to change.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={applying || result.errors.length > 0 || !!nothing}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save changes
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
