"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PURPOSE_LABEL, SOURCE_LABEL, TYPE_META, durationLabel } from "@/components/meetings/meeting-options";
import type { EmployeeMeetingRow, MeetingDetail, MeetingTotals } from "@/types/meeting-report";

export interface MeetingPrintJob {
  /** new for every Print press, so printing again always opens the dialog */
  id: number;
  from: string;
  to: string;
  /** "All executives" or the picked executive */
  who: string;
  totals: MeetingTotals;
  /** per executive; null when one executive is picked */
  rows: EmployeeMeetingRow[] | null;
  meetings: MeetingDetail[];
  truncated: boolean;
}

const dhaka = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", ...opts });
const dayFmt = dhaka({ day: "2-digit", month: "short", year: "numeric" });
const shortDay = dhaka({ weekday: "short", day: "2-digit", month: "short" });
const printedAt = dhaka({ day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const day = (d: string) => new Date(`${d}T00:00:00+06:00`);

function period(from: string, to: string): string {
  return from === to ? dayFmt.format(day(from)) : `${dayFmt.format(day(from))} – ${dayFmt.format(day(to))}`;
}

const dur = (m: number) => (m > 0 ? durationLabel(m) : "0m");

/** Kind of a meeting, for the colour mark (prints as a grey shade in black & white) */
function kind(t: string): "in" | "out" | "fair" | "duty" {
  if (t === "indoor") return "in";
  if (t === "client_site" || t === "outdoor") return "out";
  if (t === "fair") return "fair";
  return "duty";
}

/** "1:15 PM" -> minutes after midnight, for sorting (no time: last) */
function clock(t?: string | null): number {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec((t ?? "").trim());
  if (!m) return 24 * 60;
  const h = Number(m[1]) % 12 + (m[3].toUpperCase() === "PM" ? 12 : 0);
  return h * 60 + Number(m[2]);
}

function headcount(m: MeetingDetail): string {
  if (m.visit_type !== "indoor") return "—";
  const xc = m.extra_clients ?? 0;
  const xg = m.extra_guests ?? 0;
  return `${m.clients ?? 0} C · ${m.guests ?? 0} G${xc || xg ? ` (+${xc} C, +${xg} G extra)` : ""}`;
}

function stage(m: MeetingDetail): string {
  if (m.onboarded) return "Onboarded";
  return m.customer_status ? m.customer_status.toUpperCase() : "—";
}

function status(m: MeetingDetail): string {
  if (m.status === "cancelled") return `Cancelled${m.cancel_reason ? ` · ${m.cancel_reason}` : ""}`;
  if (m.status === "in_progress") return "No end time";
  return "Done";
}

// Ink-light design: black text, thin grey rules, one colour per meeting kind used only for
// marks and headings. In black & white the colours turn into grey shades and every mark also
// carries a word, so nothing depends on colour.
const CSS = `
@media screen { #mtr-print { display: none; } }
@media print {
  @page { size: A4 landscape; margin: 10mm 9mm; }
  body > *:not(#mtr-print) { display: none !important; }
  #mtr-print { display: block !important; }
}
#mtr-print { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 10px; line-height: 1.35;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
#mtr-print * { box-sizing: border-box; }
#mtr-print .top { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px;
  border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
#mtr-print h1 { font-size: 18px; margin: 0; letter-spacing: 0.2px; }
#mtr-print .org { font-size: 10px; color: #555; margin-top: 1px; }
#mtr-print .meta { text-align: right; font-size: 10px; }
#mtr-print .meta b { display: inline-block; min-width: 58px; color: #555; font-weight: normal; }
#mtr-print .meta .who { font-size: 12px; font-weight: bold; }
#mtr-print h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; margin: 14px 0 5px;
  padding-bottom: 2px; border-bottom: 0.75px solid #bbb; break-after: avoid; page-break-after: avoid; }
#mtr-print .muted { color: #555; }

/* figures */
#mtr-print .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
#mtr-print .card { border: 0.75px solid #bbb; border-radius: 4px; padding: 5px 7px; }
#mtr-print .card .l { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.4px; color: #555; }
#mtr-print .card .v { font-size: 16px; font-weight: bold; font-variant-numeric: tabular-nums; }
#mtr-print .card .s { font-size: 8.5px; color: #555; }
#mtr-print .groups { display: grid; grid-template-columns: 1.25fr 1fr 0.8fr; gap: 8px; margin-top: 8px; }
#mtr-print .grp { border: 0.75px solid #bbb; border-top-width: 3px; border-radius: 4px; padding: 5px 7px; break-inside: avoid; }
#mtr-print .grp.in { border-top-color: #047857; }
#mtr-print .grp.out { border-top-color: #1d4ed8; }
#mtr-print .grp.duty { border-top-color: #6d28d9; }
#mtr-print .grp .h { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 4px; }
#mtr-print .grp .h b { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; }
#mtr-print .grp.in .h b { color: #065f46; }
#mtr-print .grp.out .h b { color: #1e40af; }
#mtr-print .grp.duty .h b { color: #5b21b6; }
#mtr-print .grp .h span { font-size: 10px; color: #333; }
#mtr-print .kv { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px 10px; }
#mtr-print .grp.duty .kv { grid-template-columns: 1fr; }
#mtr-print .kv div { display: flex; justify-content: space-between; border-bottom: 0.5px dotted #ccc; padding: 1px 0; }
#mtr-print .kv div span:last-child { font-weight: bold; font-variant-numeric: tabular-nums; }

/* tables */
#mtr-print table { width: 100%; border-collapse: collapse; }
#mtr-print th, #mtr-print td { border-bottom: 0.5px solid #d4d4d4; padding: 3px 4px; text-align: left; vertical-align: top; }
#mtr-print thead th { background: #f1f1f1; border-bottom: 1px solid #888; font-size: 9px; font-weight: bold; }
#mtr-print thead tr.band th { background: #fff; border-bottom: 0; padding-bottom: 0; font-size: 8.5px;
  text-transform: uppercase; letter-spacing: 0.5px; text-align: center; }
#mtr-print thead tr.band th.in { color: #065f46; border-top: 2px solid #047857; }
#mtr-print thead tr.band th.out { color: #1e40af; border-top: 2px solid #1d4ed8; }
#mtr-print thead tr.band th.duty { color: #5b21b6; border-top: 2px solid #6d28d9; }
#mtr-print .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
#mtr-print .gl { border-left: 0.75px solid #bbb; }
#mtr-print tbody tr:nth-child(even) td { background: #fafafa; }
#mtr-print tr { break-inside: avoid; page-break-inside: avoid; }
#mtr-print thead { display: table-header-group; }
#mtr-print tfoot td { font-weight: bold; border-top: 1.5px solid #111; border-bottom: 0; background: #fff !important; }
#mtr-print .nowrap { white-space: nowrap; }
#mtr-print .tag { display: inline-block; border: 0.75px solid; border-radius: 3px; padding: 0 4px; font-size: 8.5px;
  font-weight: bold; text-transform: uppercase; letter-spacing: 0.3px; }
#mtr-print .tag.in { color: #065f46; border-color: #047857; }
#mtr-print .tag.out { color: #1e40af; border-color: #1d4ed8; }
#mtr-print .tag.duty { color: #5b21b6; border-color: #6d28d9; }
#mtr-print .tag.fair { color: #92400e; border-color: #b45309; }
#mtr-print tr.cx td { color: #666; }
#mtr-print tr.cx .who { text-decoration: line-through; }
#mtr-print .st-x { font-weight: bold; font-style: italic; }
#mtr-print .ph { display: block; color: #555; font-size: 9px; }
#mtr-print .d { color: #555; }
#mtr-print .foot { margin-top: 10px; border-top: 0.75px solid #bbb; padding-top: 4px; font-size: 8.5px; color: #555;
  display: flex; justify-content: space-between; gap: 12px; }
`;

function Kv({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="kv">
      {items.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Meeting Report print sheet (A4 landscape). Rendered into <body> only while printing;
 * calls window.print() once mounted and onDone() after the print dialog closes.
 */
export function MeetingPrint({ job, onDone }: { job: MeetingPrintJob; onDone: () => void }) {
  useEffect(() => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      onDone();
    };
    window.addEventListener("afterprint", finish);
    const t = window.setTimeout(() => window.print(), 150); // let the sheet paint first
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", finish);
    };
  }, [onDone]);

  const t = job.totals;
  const extra = (c: number, g: number) => (c || g ? ` (incl. ${c} C, ${g} G extra)` : "");
  // Oldest first, then by start time, so the list reads like a diary
  const meetings = [...job.meetings].sort(
    (a, b) => a.visit_date.localeCompare(b.visit_date) || clock(a.start) - clock(b.start) || a.id - b.id
  );

  return createPortal(
    <div id="mtr-print">
      <style>{CSS}</style>

      <div className="top">
        <div>
          <h1>Meeting Report</h1>
          <div className="org">Sunset Group · Customer meetings and duty</div>
        </div>
        <div className="meta">
          <div className="who">{job.who}</div>
          <div>
            <b>Period</b> {period(job.from, job.to)}
          </div>
          <div className="muted">
            <b>Printed</b> {printedAt.format(new Date())}
          </div>
        </div>
      </div>

      <h2>Overview</h2>
      <div className="cards">
        <div className="card">
          <div className="l">Total meetings</div>
          <div className="v">{t.meetings}</div>
          <div className="s">Indoor + Outdoor + Team · MG · Fair</div>
        </div>
        <div className="card">
          <div className="l">Total time</div>
          <div className="v">{dur(t.minutes)}</div>
          <div className="s">All meetings and duty</div>
        </div>
        <div className="card">
          <div className="l">Customers met</div>
          <div className="v">{t.customers}</div>
          <div className="s">
            New {t.new_customer_meetings} · Onboarded {t.onboarded_meetings} meetings
          </div>
        </div>
        <div className="card">
          <div className="l">Cancelled</div>
          <div className="v">{t.cancelled}</div>
          <div className="s">Not counted above</div>
        </div>
      </div>

      <div className="groups">
        <div className="grp in">
          <div className="h">
            <b>Indoor</b>
            <span>
              {t.indoor} meetings · {dur(t.indoor_minutes)}
            </span>
          </div>
          <Kv
            items={[
              ["Clients came", t.clients],
              ["Guests came", t.guests],
              ["New customer", t.indoor_new],
              ["Onboarded", t.indoor_onboarded],
              ["EMI", t.emi],
              ["TB", t.tb],
              ["New Share", t.new_share],
              ["Cancelled", t.indoor_cancelled],
            ]}
          />
          {(t.extra_clients > 0 || t.extra_guests > 0) && (
            <div className="muted" style={{ marginTop: 3, fontSize: 8.5 }}>
              Clients / guests{extra(t.extra_clients, t.extra_guests)}
            </div>
          )}
        </div>
        <div className="grp out">
          <div className="h">
            <b>Outdoor</b>
            <span>
              {t.outdoor} meetings · {dur(t.outdoor_minutes)}
            </span>
          </div>
          <Kv
            items={[
              ["Visit", t.visit],
              ["Payment collection", t.payment_collection],
              ["New customer", t.outdoor_new],
              ["Onboarded", t.outdoor_onboarded],
              ["Cancelled", t.outdoor_cancelled],
            ]}
          />
        </div>
        <div className="grp duty">
          <div className="h">
            <b>Team · MG · Fair</b>
            <span>{t.team + t.mg + t.fair}</span>
          </div>
          <Kv
            items={[
              ["Team meeting", `${t.team} · ${dur(t.team_minutes)}`],
              ["MG meeting", `${t.mg} · ${dur(t.mg_minutes)}`],
              ["Fair duty", `${t.fair} · ${dur(t.fair_minutes)}`],
            ]}
          />
        </div>
      </div>

      {job.rows && job.rows.length > 0 && (
        <>
          <h2>By executive ({job.rows.length})</h2>
          <table>
            <thead>
              <tr className="band">
                <th colSpan={4} />
                <th colSpan={7} className="in gl">Indoor</th>
                <th colSpan={4} className="out gl">Outdoor</th>
                <th colSpan={3} className="duty gl">Team · MG · Fair</th>
                <th className="gl" />
              </tr>
              <tr>
                <th>ID</th>
                <th>Executive</th>
                <th className="n">Total</th>
                <th className="n">Time</th>
                <th className="n gl">Mtg</th>
                <th className="n">Time</th>
                <th className="n">Clients</th>
                <th className="n">Guests</th>
                <th className="n">EMI</th>
                <th className="n">TB</th>
                <th className="n">NS</th>
                <th className="n gl">Mtg</th>
                <th className="n">Time</th>
                <th className="n">Visit</th>
                <th className="n">Collect.</th>
                <th className="n gl">Team</th>
                <th className="n">MG</th>
                <th className="n">Fair</th>
                <th className="n gl">Cancelled</th>
              </tr>
            </thead>
            <tbody>
              {job.rows.map((r) => (
                <tr key={r.employee_id}>
                  <td className="nowrap muted">{r.employee_id}</td>
                  <td>
                    <b>{r.employee_name}</b>
                    {r.designation ? <span className="ph">{r.designation}</span> : null}
                  </td>
                  <td className="n">
                    <b>{r.meetings}</b>
                  </td>
                  <td className="n">{dur(r.minutes)}</td>
                  <td className="n gl">
                    <b>{r.indoor}</b>
                  </td>
                  <td className="n">{dur(r.indoor_minutes)}</td>
                  <td className="n">{r.clients}</td>
                  <td className="n">{r.guests}</td>
                  <td className="n">{r.emi}</td>
                  <td className="n">{r.tb}</td>
                  <td className="n">{r.new_share}</td>
                  <td className="n gl">
                    <b>{r.outdoor}</b>
                  </td>
                  <td className="n">{dur(r.outdoor_minutes)}</td>
                  <td className="n">{r.visit}</td>
                  <td className="n">{r.payment_collection}</td>
                  <td className="n gl">{r.team}</td>
                  <td className="n">{r.mg}</td>
                  <td className="n">{r.fair}</td>
                  <td className="n gl">{r.cancelled}</td>
                </tr>
              ))}
            </tbody>
            {job.rows.length > 1 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total</td>
                  <td className="n">{t.meetings}</td>
                  <td className="n">{dur(t.minutes)}</td>
                  <td className="n gl">{t.indoor}</td>
                  <td className="n">{dur(t.indoor_minutes)}</td>
                  <td className="n">{t.clients}</td>
                  <td className="n">{t.guests}</td>
                  <td className="n">{t.emi}</td>
                  <td className="n">{t.tb}</td>
                  <td className="n">{t.new_share}</td>
                  <td className="n gl">{t.outdoor}</td>
                  <td className="n">{dur(t.outdoor_minutes)}</td>
                  <td className="n">{t.visit}</td>
                  <td className="n">{t.payment_collection}</td>
                  <td className="n gl">{t.team}</td>
                  <td className="n">{t.mg}</td>
                  <td className="n">{t.fair}</td>
                  <td className="n gl">{t.cancelled}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </>
      )}

      <h2>All meetings ({meetings.length})</h2>
      {meetings.length === 0 ? (
        <div className="muted">No meetings in this period.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th className="n" style={{ width: "3%" }}>#</th>
              <th style={{ width: "8%" }}>Date</th>
              <th style={{ width: "13%" }}>Time</th>
              <th style={{ width: "11%" }}>Executive</th>
              <th style={{ width: "7%" }}>Type</th>
              <th>Customer / title</th>
              <th style={{ width: "8%" }}>Category</th>
              <th style={{ width: "7%" }}>Stage</th>
              <th style={{ width: "8%" }}>Purpose</th>
              <th style={{ width: "10%" }}>Clients · Guests</th>
              <th style={{ width: "11%" }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {meetings.map((m, i) => {
              const k = kind(m.visit_type);
              const cancelled = m.status === "cancelled";
              return (
                <tr key={m.id} className={cancelled ? "cx" : undefined}>
                  <td className="n muted">{i + 1}</td>
                  <td className="nowrap">{shortDay.format(day(m.visit_date))}</td>
                  <td className="nowrap">
                    {m.start ?? "—"} – {m.end ?? "—"} <span className="d">({dur(m.minutes)})</span>
                  </td>
                  <td>{m.employee_name}</td>
                  <td>
                    <span className={`tag ${k}`}>{TYPE_META[m.visit_type]?.short ?? m.visit_type}</span>
                  </td>
                  <td>
                    <span className="who">{m.customer_name ?? m.title ?? TYPE_META[m.visit_type]?.label ?? "—"}</span>
                    {m.customer_phone && <span className="ph">{m.customer_phone}</span>}
                  </td>
                  <td>{m.customer_source ? SOURCE_LABEL[m.customer_source] ?? m.customer_source : "—"}</td>
                  <td>{stage(m)}</td>
                  <td>{m.purpose ? PURPOSE_LABEL[m.purpose] ?? m.purpose : "—"}</td>
                  <td className="nowrap">{headcount(m)}</td>
                  <td className={cancelled ? "st-x" : undefined}>{status(m)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {job.truncated && (
        <div className="muted" style={{ marginTop: 4 }}>
          Only the latest 3,000 meetings are listed. Print a shorter period to see all.
        </div>
      )}

      <div className="foot">
        <span>C = clients · G = guests · NS = New Share · TB = token to booking. Cancelled meetings are not counted in the totals.</span>
        <span>Sunset Group · Meeting Report</span>
      </div>
    </div>,
    document.body
  );
}
