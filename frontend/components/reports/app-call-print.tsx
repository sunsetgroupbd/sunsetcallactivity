"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { AppCallItem, AppCallTotals, AppEmployeeRow } from "@/types/app-activity";

/** Every call on the phone: outgoing + incoming + missed + rejected */
const totalCalls = (c: AppCallTotals) => c.outgoing + c.incoming + c.missed + (c.rejected ?? 0);

export interface AppCallPrintJob {
  /** new for every Print press, so printing again always opens the dialog */
  id: number;
  from: string;
  to: string;
  /** "office" = only calls that started 10 AM - 7 PM */
  hours?: "all" | "office";
  /** last-sync filter in use, e.g. "on 30 Dec 2026" */
  syncNote?: string;
  /** "All Employees" or the picked employee */
  who: string;
  rows: AppEmployeeRow[];
  /** sim_number -> calls; missing when only the summary is printed */
  calls: Record<string, AppCallItem[]> | null;
  /** SIMs whose call list was cut short by the server */
  truncated: string[];
}

function dur(sec?: number | null): string {
  if (!sec) return "0s";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

const dhaka = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", ...opts });
// Bangladesh time with AM/PM, e.g. "29 Dec, 6:25 PM"
const ampm = (opts: Intl.DateTimeFormatOptions) => {
  const f = dhaka({ ...opts, hour12: true });
  return { format: (d: Date) => f.format(d).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase()) };
};
const callTime = ampm({ day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
const printedAt = ampm({ day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const dayFmt = dhaka({ day: "2-digit", month: "short", year: "numeric" });

/** When the phone last synced (same time the report page shows) */
function lastSync(r: AppEmployeeRow): string {
  const t = r.last_seen_at;
  return t ? callTime.format(new Date(t)) : "Never";
}

const TYPE: Record<AppCallItem["call_type"], string> = {
  outgoing: "Out",
  incoming: "In",
  missed: "Missed",
  rejected: "Rejected",
};

function period(from: string, to: string): string {
  const f = dayFmt.format(new Date(`${from}T00:00:00+06:00`));
  if (from === to) return f;
  return `${f} – ${dayFmt.format(new Date(`${to}T00:00:00+06:00`))}`;
}

// Plain black-on-white styles: the same sheet prints well in colour and in black & white
const CSS = `
@media screen { #acr-print { display: none; } }
@media print {
  @page { size: A4 portrait; margin: 12mm 10mm; }
  body > *:not(#acr-print) { display: none !important; }
  #acr-print { display: block !important; }
}
#acr-print { font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 10.5px; line-height: 1.35; }
#acr-print h1 { font-size: 16px; margin: 0; }
#acr-print h2 { font-size: 12px; margin: 14px 0 4px; break-after: avoid; page-break-after: avoid; }
#acr-print .meta { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1.5px solid #000; padding-bottom: 6px; margin-bottom: 10px; }
#acr-print .muted { color: #444; }
#acr-print table { width: 100%; border-collapse: collapse; }
#acr-print th, #acr-print td { border: 0.75px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
#acr-print th { background: #eee; font-weight: bold; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
#acr-print td.n, #acr-print th.n { text-align: right; font-variant-numeric: tabular-nums; }
#acr-print tr { break-inside: avoid; page-break-inside: avoid; }
#acr-print thead { display: table-header-group; }
#acr-print tfoot td { font-weight: bold; border-top: 1.5px solid #000; }
#acr-print .missed { font-weight: bold; }
#acr-print .sec { break-inside: auto; }
#acr-print .foot { margin-top: 12px; border-top: 0.75px solid #999; padding-top: 4px; font-size: 9px; color: #444; }
`;

/**
 * App Call Report print sheet. Rendered into <body> only while printing;
 * calls window.print() once mounted and onDone() after the print dialog closes.
 */
export function AppCallPrint({ job, onDone }: { job: AppCallPrintJob; onDone: () => void }) {
  useEffect(() => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      onDone();
    };
    window.addEventListener("afterprint", finish);
    // Let the sheet paint before the dialog opens
    const t = window.setTimeout(() => {
      window.print();
    }, 150);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", finish);
    };
  }, [onDone]);

  const totals = job.rows.reduce(
    (t, r) => ({
      total: t.total + totalCalls(r.calls),
      outgoing: t.outgoing + r.calls.outgoing,
      connected: t.connected + r.calls.connected,
      incoming: t.incoming + r.calls.incoming,
      missed: t.missed + r.calls.missed,
      rejected: t.rejected + (r.calls.rejected ?? 0),
      talk: t.talk + r.calls.talk_sec,
    }),
    { total: 0, outgoing: 0, connected: 0, incoming: 0, missed: 0, rejected: 0, talk: 0 }
  );

  return createPortal(
    <div id="acr-print">
      <style>{CSS}</style>
      <div className="meta">
        <div>
          <h1>App Call Report</h1>
          <div>Sunset Group</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div>
            <b>Period:</b> {period(job.from, job.to)}
          </div>
          <div>
            <b>Calls:</b> {job.hours === "office" ? "10 AM – 7 PM only" : "24 hours"}
          </div>
          {job.syncNote && (
            <div>
              <b>Last sync:</b> {job.syncNote}
            </div>
          )}
          <div>
            <b>Employee:</b> {job.who}
          </div>
          <div className="muted">Printed {printedAt.format(new Date())}</div>
        </div>
      </div>

      <h2>Summary</h2>
      <table>
        <thead>
          <tr>
            <th className="n">#</th>
            <th>ID</th>
            <th>Employee</th>
            <th>SIM</th>
            <th className="n">Total</th>
            <th className="n">Outgoing</th>
            <th className="n">Connected</th>
            <th className="n">Incoming</th>
            <th className="n">Missed</th>
            <th className="n">Rejected</th>
            <th className="n">Talk time</th>
            <th>Last sync</th>
          </tr>
        </thead>
        <tbody>
          {job.rows.map((r, i) => (
            <tr key={r.sim_number}>
              <td className="n">{i + 1}</td>
              <td>{r.employee_id ?? "—"}</td>
              <td>{r.employee_name}</td>
              <td>0{r.sim_number}</td>
              <td className="n"><b>{totalCalls(r.calls)}</b></td>
              <td className="n">{r.calls.outgoing}</td>
              <td className="n">{r.calls.connected}</td>
              <td className="n">{r.calls.incoming}</td>
              <td className="n">{r.calls.missed}</td>
              <td className="n">{r.calls.rejected ?? 0}</td>
              <td className="n">{dur(r.calls.talk_sec)}</td>
              <td style={{ whiteSpace: "nowrap" }}>{lastSync(r)}</td>
            </tr>
          ))}
        </tbody>
        {job.rows.length > 1 && (
          <tfoot>
            <tr>
              <td colSpan={4}>Total ({job.rows.length})</td>
              <td className="n">{totals.total}</td>
              <td className="n">{totals.outgoing}</td>
              <td className="n">{totals.connected}</td>
              <td className="n">{totals.incoming}</td>
              <td className="n">{totals.missed}</td>
              <td className="n">{totals.rejected}</td>
              <td className="n">{dur(totals.talk)}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>

      {job.calls &&
        job.rows.map((r) => {
          const list = job.calls?.[r.sim_number] ?? [];
          return (
            <div key={r.sim_number} className="sec">
              <h2>
                {r.employee_name}
                {r.employee_id ? ` · ID ${r.employee_id}` : ""} · 0{r.sim_number}
                <span className="muted" style={{ fontWeight: "normal" }}>
                  {"  "}— {totalCalls(r.calls)} total · {r.calls.outgoing} out · {r.calls.connected} connected · {r.calls.incoming} in · {r.calls.missed} missed · {r.calls.rejected ?? 0} rejected · talk {dur(r.calls.talk_sec)} · last sync {lastSync(r)}
                </span>
              </h2>
              {list.length === 0 ? (
                <div className="muted">No calls in this period.</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th className="n" style={{ width: "6%" }}>#</th>
                      <th style={{ width: "24%" }}>Date &amp; time</th>
                      <th>Number</th>
                      <th style={{ width: "14%" }}>Type</th>
                      <th className="n" style={{ width: "14%" }}>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((c, i) => (
                      <tr key={`${c.started_at}-${i}`}>
                        <td className="n">{i + 1}</td>
                        <td>{callTime.format(new Date(c.started_at))}</td>
                        <td>{c.phone_number || "Hidden number"}</td>
                        <td className={c.call_type === "missed" ? "missed" : undefined}>{TYPE[c.call_type]}</td>
                        <td className="n">
                          {c.call_type === "outgoing" || c.call_type === "incoming" ? dur(c.duration_sec) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {job.truncated.includes(r.sim_number) && (
                <div className="muted">Only the first {list.length} calls are shown. Print a shorter period to see all.</div>
              )}
            </div>
          );
        })}

      <div className="foot">Calls sent by the Sunset phone app. Connected = outgoing calls that were answered.</div>
    </div>,
    document.body
  );
}
