"use client";

import React from "react";
import type {
  EmployeeTracker,
  TrackerMetricsRow,
  TrackerPortfolio,
} from "@/types/monthly-tracker";

/**
 * One employee = one A4 landscape page, laid out like the
 * "Monthly Tracker | Sunset Group" template.
 */

const inFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function num(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  return inFmt.format(Math.round(v));
}

function fmtDate(d?: string | null): string {
  if (!d) return "";
  const dt = new Date(`${d}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  const mon = dt.toLocaleString("en-US", { month: "short" });
  return `${String(dt.getDate()).padStart(2, "0")} ${mon}, ${String(dt.getFullYear()).slice(-2)}`;
}

function score(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

const cell = "border border-black px-1 py-[3px] align-middle text-black";
const head = `${cell} bg-gray-200 font-bold text-center leading-tight`;
const sectionTitle =
  "border border-black bg-gray-300 px-2 py-1 font-extrabold text-black uppercase tracking-wide text-[9px] text-left";

function KV({
  label,
  value,
  auto,
  className = "",
}: {
  label: string;
  value: React.ReactNode;
  auto?: boolean;
  className?: string;
}) {
  return (
    <td className={`${cell} text-center ${className}`}>
      <div className="text-[7px] font-bold text-black leading-tight">{label}</div>
      <div className="font-mono font-bold text-[9px] leading-tight min-h-[11px]">
        {value}
        {auto && <sup className="text-[6px] font-bold italic text-black ml-0.5">auto</sup>}
      </div>
    </td>
  );
}

/** EMI / TB / IRTB / CTB boxes show 0 when nothing is entered, like the paper template. */
function num0(v: number | null | undefined): string {
  return num(v ?? 0);
}

function PortfolioRow({ p }: { p: TrackerPortfolio }) {
  const a = (f: string) => p.auto_fields.includes(f);
  const num = num0;
  return (
    <table className="w-full border-collapse table-fixed">
      <tbody>
        <tr>
          <td colSpan={6} className={`${head} text-[8px]`}>EMI</td>
          <td colSpan={5} className={`${head} text-[8px]`}>TB</td>
          <td colSpan={4} className={`${head} text-[8px]`}>IRTB</td>
          <td colSpan={4} className={`${head} text-[8px]`}>CTB</td>
        </tr>
        <tr>
          <KV label="EMI Client" value={num(p.emi_client)} auto={a("emi_client")} />
          <KV label="EMI Monthly" value={num(p.emi_monthly)} />
          <KV label="EMI Collected" value={num(p.emi_collected)} auto />
          <KV label="EMI Irregular" value={num(p.emi_irregular)} />
          <KV label="EMI Irregular Amount" value={num(p.emi_irregular_amount)} />
          <KV label="EMI Regular" value={num(p.emi_regular)} />
          <KV label="TB-CL-Q" value={num(p.tb_cl_qnty)} auto={a("tb_cl_qnty")} />
          <KV label="TB-Sh-Q" value={num(p.tb_sh_qnty)} />
          <KV label="TB-Sh-P" value={num(p.tb_sh_price)} />
          <KV label="TB-Sh-C" value={num(p.tb_sh_col)} auto={a("tb_sh_col")} />
          <KV label="TB-SH-D" value={num(p.tb_sh_dues)} />
          <KV label="IRTB-CL-Q" value={num(p.irtb_cl_qnty)} />
          <KV label="IRTB-CL-SH-P" value={num(p.irtb_cl_sh_price)} />
          <KV label="IRTB-SH-C" value={num(p.irtb_sh_col)} />
          <KV label="IRTB-SH-D" value={num(p.irtb_sh_dues)} />
          <KV label="CTB-CL-Q" value={num(p.ctb_cl_qnty)} />
          <KV label="CTB-CL-SH-P" value={num(p.ctb_cl_sh_price)} />
          <KV label="CTB-SH-C" value={num(p.ctb_sh_col)} />
          <KV label="CTB-SH-D" value={num(p.ctb_sh_dues)} />
        </tr>
      </tbody>
    </table>
  );
}

const METRIC_HEADERS = [
  "TG", "New Sales", "Token to Booking", "EMI", "HP", "P", "Fup", "Total Active Lead",
  "Total Calls Dialed", "WP Calls Dialed", "WP Text", "Hold", "Cancel", "In done", "Out Done",
  "Sold from Fair Leads", "Sold From FB Leads", "Sold From Other Leads",
];

function MetricCells({ r }: { r: TrackerMetricsRow }) {
  if (r.is_future) {
    return (
      <>
        {METRIC_HEADERS.map((h) => (
          <td key={h} className={`${cell} text-center font-mono text-black`}>
            {["HP", "P", "Fup", "Total Active Lead", "Hold", "Cancel"].includes(h) ? "" : "0"}
          </td>
        ))}
      </>
    );
  }
  const vals: (number | null | undefined)[] = [
    r.tg, r.new_sales, r.tb, r.emi, r.hp, r.p, r.fup, r.total_active_lead,
    r.total_calls, r.wp_calls, r.wp_text, r.hold, r.cancel, r.in_done, r.out_done,
    r.sold_fair, r.sold_fb, r.sold_other,
  ];
  return (
    <>
      {vals.map((v, i) => (
        <td key={METRIC_HEADERS[i]} className={`${cell} text-center font-mono`}>
          {num(v)}
        </td>
      ))}
    </>
  );
}

export function MonthlyTrackerSheet({
  tracker,
  monthLabel,
}: {
  tracker: EmployeeTracker;
  monthLabel: string;
}) {
  const { header: h, portfolio, scores: s, weekly_rows, plan_rows, plan_totals } = tracker;
  const pr = tracker.period_row ?? null; // Daily / Range view
  const monthly_rows = pr ? [pr, ...tracker.monthly_rows] : tracker.monthly_rows;
  const upperMonth = monthLabel.toUpperCase();

  return (
    <div className="tracker-sheet bg-white text-black text-[8px] leading-tight font-sans w-full space-y-1">
      {/* ── Header ─────────────────────────────────────────────── */}
      <table className="w-full border-collapse table-fixed">
        <tbody>
          <tr>
            <td className={`${cell} text-left`} colSpan={2}>
              <div className="text-[7px] font-bold text-black">Name</div>
              <div className="font-extrabold text-[10px]">{h.name}</div>
              <div className="font-mono text-[7px]">Job ID: {h.job_id}</div>
            </td>
            <KV label="TL" value={h.tl_name || "—"} />
            <KV label="CO" value={h.co_name || "—"} />
            <KV label="Position" value={h.position} />
            <KV label="FB Lead" value={num(h.fb_lead)} auto />
            <KV label="Fair Lead" value={num(h.fair_lead)} auto />
            <KV label="Other Lead" value={num(h.other_lead)} auto />
            <KV label="Total Lead" value={num(h.total_lead)} auto />
            <KV label="TWD" value={num(h.twd)} />
            <KV label={pr ? "Present (report days)" : "Total Present"} value={num(h.total_present)} />
            <KV label={pr ? "Period Target" : "Monthly Target"} value={num(pr ? pr.tg : h.monthly_target)} />
            <td className={`${cell} text-center`} colSpan={2}>
              <div className="text-[7px] font-bold text-black">Month Name</div>
              <div className="font-extrabold text-[10px]">{monthLabel}</div>
            </td>
          </tr>
        </tbody>
      </table>

      {/* ── EMI / TB / IRTB / CTB ──────────────────────────────── */}
      <PortfolioRow p={portfolio} />

      {/* ── Scores ─────────────────────────────────────────────── */}
      <table className="w-full border-collapse table-fixed">
        <tbody>
          <tr>
            <KV label="Sheet Score (10)" value={score(s.sheet)} />
            <KV label="Call Score (20)" value={`${score(s.call)}`} />
            <KV label="Indoor Score (10)" value={score(s.indoor)} />
            <KV label="Outdoor Score (5)" value={score(s.outdoor)} />
            <KV label="Sales Score (50)" value={score(s.sales)} />
            <KV label="Attendance Score (5)" value={score(s.attendance)} />
            <KV label="Marking (Out of 100)" value={score(s.marking)} className="bg-gray-200" />
          </tr>
        </tbody>
      </table>

      {/* ── Monthly performance ────────────────────────────────── */}
      <table className="w-full border-collapse table-fixed">
        <thead>
          <tr>
            <th colSpan={19} className={sectionTitle}>
              Monthly Performance &amp; Activity Tracking — {upperMonth}
            </th>
          </tr>
          <tr>
            <th className={`${head} w-[52px]`}>Month Name</th>
            {METRIC_HEADERS.map((x) => (
              <th key={x} className={head}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthly_rows.map((r) => (
            <tr key={r.label}>
              <td className={`${cell} font-bold`}>{r.label}</td>
              <MetricCells r={r} />
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── Weekly activities ──────────────────────────────────── */}
      <table className="w-full border-collapse table-fixed">
        <thead>
          <tr>
            <th colSpan={20} className={sectionTitle}>Weekly Activities – {upperMonth}</th>
          </tr>
          <tr>
            <th className={`${head} w-[52px]`}>Checkpoint</th>
            {METRIC_HEADERS.map((x) => (
              <th key={x} className={head}>{x}</th>
            ))}
            <th className={head}>Sheet Score (Out of 10)</th>
          </tr>
        </thead>
        <tbody>
          {weekly_rows.map((r) => (
            <tr key={r.label}>
              <td className={`${cell} font-bold`}>{r.label}</td>
              <MetricCells r={r} />
              <td className={`${cell} text-center font-mono`}>
                {r.sheet_score !== null && r.sheet_score !== undefined ? score(r.sheet_score) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── Probable collection plan ───────────────────────────── */}
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th colSpan={12} className={sectionTitle}>
              Monthly Probable Collection Plan — {plan_totals.count} Client Record(s)
            </th>
            <th colSpan={7} className={`${sectionTitle} text-right font-mono normal-case`}>
              PAID: {num(plan_totals.paid)} | UNPAID: {num(plan_totals.unpaid)} | EXPECTED: {num(plan_totals.expected)}
            </th>
          </tr>
          <tr>
            {[
              "Cx Name", "Project", "Package Name", "Unit", "Paid", "Unpaid", "Collection Date",
              "Next Collec Date", "Next Collec Date", "IN / Out Plan", "Date-1", "Date 2",
              "New Sales", "TB", "EMI", "New Lead Status", "Prob %", "Remarks",
            ].map((x, i) => (
              <th key={`${x}-${i}`} className={head} colSpan={x === "Remarks" ? 2 : 1}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan_rows.length === 0 ? (
            <tr>
              <td colSpan={19} className={`${cell} text-center text-black py-2`}>
                No collections or commitments due this month.
              </td>
            </tr>
          ) : (
            plan_rows.map((r) => (
              <tr key={r.customer_key}>
                <td className={`${cell} font-bold uppercase`}>{r.customer_name}</td>
                <td className={cell}>{r.project}</td>
                <td className={cell}>{r.package_name}</td>
                <td className={cell}>{r.unit}</td>
                <td className={`${cell} text-right font-mono`}>{num(r.paid)}</td>
                <td className={`${cell} text-right font-mono`}>{num(r.unpaid)}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{fmtDate(r.collection_date)}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{fmtDate(r.next_date_1)}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{fmtDate(r.next_date_2)}</td>
                <td className={`${cell} text-center`}>{r.in_out_plan}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{fmtDate(r.date_1)}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{fmtDate(r.date_2)}</td>
                <td className={`${cell} text-center`}>{r.is_new_sales ? "✓" : ""}</td>
                <td className={`${cell} text-right font-mono`}>{num(r.tb_amount)}</td>
                <td className={`${cell} text-right font-mono`}>{num(r.emi_amount)}</td>
                <td className={`${cell} text-center font-bold`}>{r.lead_status || "—"}</td>
                <td className={`${cell} text-center font-mono`}>
                  {r.prob_pct !== null && r.prob_pct !== undefined ? `${r.prob_pct}%` : ""}
                </td>
                <td className={cell} colSpan={2}>{r.remarks}</td>
              </tr>
            ))
          )}
          <tr className="font-bold bg-gray-200">
            <td colSpan={4} className={`${cell} text-right uppercase`}>
              Totals ({plan_totals.count} entries)
            </td>
            <td className={`${cell} text-right font-mono`}>{num(plan_totals.paid)}</td>
            <td className={`${cell} text-right font-mono`}>{num(plan_totals.unpaid)}</td>
            <td colSpan={7} className={`${cell} text-center`}>
              Expected Net Collection: <span className="font-mono">{num(plan_totals.expected)}</span>
            </td>
            <td className={`${cell} text-right font-mono`}>{num(plan_totals.tb)}</td>
            <td className={`${cell} text-right font-mono`}>{num(plan_totals.emi)}</td>
            <td className={`${cell} text-center`}>—</td>
            <td colSpan={3} className={`${cell} text-center`}>Summary Total</td>
          </tr>
        </tbody>
      </table>
      <p className="text-[7px] text-black">
        Expected = (Paid + Unpaid) × Prob% • Call score target: 220 calls × {s.elapsed_working_days} working
        days − 13.75/Indoor − 27.5/Outdoor = {num(s.call_target)} • WP target {num(s.wp_target)} texts •
        Sheet score = average of {s.sheet_scores_given} checkpoint score(s) • &quot;auto&quot; = from employee entries
      </p>
    </div>
  );
}
