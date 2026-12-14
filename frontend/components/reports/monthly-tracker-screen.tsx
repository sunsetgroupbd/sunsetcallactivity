"use client";

import React from "react";
import Link from "next/link";
import { CalendarCheck, Edit3, Wallet } from "lucide-react";
import { PERFORMANCE_HELP } from "@/lib/performance-glossary";
import type {
  EmployeeTracker,
  TrackerMetricsRow,
  TrackerPortfolio,
  TrackerScores,
} from "@/types/monthly-tracker";

/**
 * On-screen view of one employee's Performance Report (scorecard), styled like the old
 * Performance & Collection report. Printing uses MonthlyTrackerSheet instead.
 */

const inFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  return inFmt.format(Math.round(v));
}

export function fmtTaka(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  return `৳${inFmt.format(Math.round(v))}`;
}

function fmtDate(d?: string | null): string {
  if (!d) return "-";
  const dt = new Date(`${d}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function sc(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/* ── Header + portfolio boxes ─────────────────────────────────────────── */

function HeaderItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-l border-slate-300 pl-3 first:border-l-0 first:pl-0">
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">{label}:</span>
      <span className="font-semibold text-slate-800">{value}</span>
    </div>
  );
}

function Box({
  label,
  value,
  tone = "text-slate-900",
  auto,
  help,
}: {
  label: string;
  value: React.ReactNode;
  tone?: string;
  auto?: boolean;
  /** Key in PERFORMANCE_HELP; shown as a hover tooltip */
  help?: string;
}) {
  const tip = help ? PERFORMANCE_HELP[help] : undefined;
  return (
    <div className={`bg-white p-1.5 rounded border border-slate-200 text-center ${tip ? "cursor-help" : ""}`} title={tip}>
      <span
        className={`text-[9px] text-slate-500 font-semibold block leading-tight ${
          tip ? "underline decoration-dotted decoration-slate-400 underline-offset-2" : ""
        }`}
      >
        {label}
        {auto && <span className="ml-0.5 text-[8px] font-bold text-emerald-600">• auto</span>}
      </span>
      <span className={`font-bold ${tone}`}>{value}</span>
    </div>
  );
}

function PortfolioBoxes({ p }: { p: TrackerPortfolio }) {
  const a = (f: string) => p.auto_fields.includes(f);
  const groups: { title: string; tone: string; items: React.ReactNode[] }[] = [
    {
      title: "EMI",
      tone: "text-sky-800 bg-sky-50 border-sky-200",
      items: [
        <Box key="c" label="EMI Client" value={fmtNum(p.emi_client ?? 0)} auto={a("emi_client")} />,
        <Box key="m" label="EMI Monthly" value={fmtTaka(p.emi_monthly ?? 0)} />,
        <Box key="col" label="EMI Collected" value={fmtTaka(p.emi_collected)} tone="text-sky-700" auto />,
        <Box key="i" label="EMI Irregular" value={fmtNum(p.emi_irregular ?? 0)} tone="text-amber-700" />,
        <Box key="ia" label="Irregular Amount" value={fmtTaka(p.emi_irregular_amount ?? 0)} tone="text-amber-700" />,
        <Box key="r" label="EMI Regular" value={fmtNum(p.emi_regular ?? 0)} tone="text-emerald-700" />,
      ],
    },
    {
      title: "TB",
      tone: "text-purple-800 bg-purple-50 border-purple-200",
      items: [
        <Box key="q" label="TB-CL-Q" help="tb_cl_qnty" value={fmtNum(p.tb_cl_qnty ?? 0)} auto={a("tb_cl_qnty")} />,
        <Box key="sq" label="TB-Sh-Q" help="tb_sh_qnty" value={fmtNum(p.tb_sh_qnty ?? 0)} />,
        <Box key="p" label="TB-Sh-P" help="tb_sh_price" value={fmtTaka(p.tb_sh_price ?? 0)} />,
        <Box key="c" label="TB-Sh-C" help="tb_sh_col" value={fmtTaka(p.tb_sh_col ?? 0)} tone="text-purple-700" auto={a("tb_sh_col")} />,
        <Box key="d" label="TB-SH-D" help="tb_sh_dues" value={fmtTaka(p.tb_sh_dues ?? 0)} tone="text-rose-700" />,
      ],
    },
    {
      title: "IRTB",
      tone: "text-amber-800 bg-amber-50 border-amber-200",
      items: [
        <Box key="q" label="IRTB-CL-Q" help="irtb_cl_qnty" value={fmtNum(p.irtb_cl_qnty ?? 0)} />,
        <Box key="p" label="IRTB-CL-SH-P" help="irtb_cl_sh_price" value={fmtTaka(p.irtb_cl_sh_price ?? 0)} />,
        <Box key="c" label="IRTB-SH-C" help="irtb_sh_col" value={fmtTaka(p.irtb_sh_col ?? 0)} tone="text-amber-700" />,
        <Box key="d" label="IRTB-SH-D" help="irtb_sh_dues" value={fmtTaka(p.irtb_sh_dues ?? 0)} tone="text-rose-700" />,
      ],
    },
    {
      title: "CTB",
      tone: "text-rose-800 bg-rose-50 border-rose-200",
      items: [
        <Box key="q" label="CTB-CL-Q" help="ctb_cl_qnty" value={fmtNum(p.ctb_cl_qnty ?? 0)} />,
        <Box key="p" label="CTB-CL-SH-P" help="ctb_cl_sh_price" value={fmtTaka(p.ctb_cl_sh_price ?? 0)} />,
        <Box key="c" label="CTB-SH-C" help="ctb_sh_col" value={fmtTaka(p.ctb_sh_col ?? 0)} tone="text-rose-700" />,
        <Box key="d" label="CTB-SH-D" help="ctb_sh_dues" value={fmtTaka(p.ctb_sh_dues ?? 0)} tone="text-rose-700" />,
      ],
    },
  ];
  return (
    <div className="grid gap-2 lg:grid-cols-[6fr_5fr_4fr_4fr]">
      {groups.map((g) => (
        <div key={g.title} className={`rounded-lg border p-1.5 ${g.tone}`}>
          <div
            className={`text-[10px] font-extrabold uppercase tracking-wider mb-1 px-0.5 w-fit ${
              g.title !== "EMI" ? "cursor-help underline decoration-dotted underline-offset-2" : ""
            }`}
            title={g.title !== "EMI" ? PERFORMANCE_HELP[g.title] : undefined}
          >
            {g.title}
          </div>
          <div
            className="grid gap-1 text-[10px]"
            style={{ gridTemplateColumns: `repeat(${g.items.length}, minmax(0, 1fr))` }}
          >
            {g.items}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Scores ───────────────────────────────────────────────────────────── */

function ScoreCard({
  label,
  value,
  max,
  bar,
  hint,
}: {
  label: string;
  value: number;
  max: number;
  bar: string;
  hint?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2" title={hint}>
      <div className="flex items-baseline justify-between gap-1">
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
        <span className="text-xs font-extrabold text-slate-900">
          {sc(value)}
          <span className="text-[10px] font-semibold text-slate-400">/{max}</span>
        </span>
      </div>
      <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function ScoreStrip({ s }: { s: TrackerScores }) {
  const markTone =
    s.marking >= 80
      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
      : s.marking >= 50
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : "border-rose-300 bg-rose-50 text-rose-800";
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      <ScoreCard label="Sheet" value={s.sheet} max={10} bar="bg-slate-600"
        hint={`Average of ${s.sheet_scores_given} checkpoint score(s)`} />
      <ScoreCard label="Call" value={s.call} max={20} bar="bg-sky-600"
        hint={`Calls ${sc(s.call_part)}/16 (target ${fmtNum(s.call_target)}) + WP ${sc(s.wp_part)}/4 (target ${fmtNum(s.wp_target)})`} />
      <ScoreCard label="Indoor" value={s.indoor} max={10} bar="bg-indigo-600" />
      <ScoreCard label="Outdoor" value={s.outdoor} max={5} bar="bg-teal-600" />
      <ScoreCard label="Sales" value={s.sales} max={50} bar="bg-emerald-600" />
      <ScoreCard label="Attendance" value={s.attendance} max={5} bar="bg-amber-500" />
      <div className={`rounded-lg border-2 p-2 flex flex-col justify-center col-span-2 sm:col-span-1 ${markTone}`}>
        <span className="text-[10px] font-extrabold uppercase tracking-wide">Marking</span>
        <span className="text-xl font-black leading-tight">
          {sc(s.marking)}
          <span className="text-xs font-bold opacity-70">/100</span>
        </span>
      </div>
    </div>
  );
}

/* ── Metrics tables ───────────────────────────────────────────────────── */

const COLS: { key: keyof TrackerMetricsRow; label: string; tone?: string; money?: boolean; blankWhenNull?: boolean }[] = [
  { key: "tg", label: "TG", money: true },
  { key: "new_sales", label: "New Sales", tone: "text-emerald-700", money: true },
  { key: "tb", label: "Token to Booking", tone: "text-purple-700", money: true },
  { key: "emi", label: "EMI", tone: "text-sky-700", money: true },
  { key: "hp", label: "HP", tone: "text-rose-700", blankWhenNull: true },
  { key: "p", label: "P", tone: "text-amber-700", blankWhenNull: true },
  { key: "fup", label: "Fup", tone: "text-sky-700", blankWhenNull: true },
  { key: "total_active_lead", label: "Total Active Lead", blankWhenNull: true },
  { key: "total_calls", label: "Total Calls" },
  { key: "wp_calls", label: "WP Calls", tone: "text-green-700" },
  { key: "wp_text", label: "WP Text", tone: "text-green-700" },
  { key: "hold", label: "Hold", tone: "text-amber-700", blankWhenNull: true },
  { key: "cancel", label: "Cancel", tone: "text-rose-700", blankWhenNull: true },
  { key: "in_done", label: "In Done", tone: "text-indigo-700" },
  { key: "out_done", label: "Out Done", tone: "text-teal-700" },
  { key: "sold_fair", label: "Sold Fair", tone: "text-emerald-700" },
  { key: "sold_fb", label: "Sold FB", tone: "text-sky-700" },
  { key: "sold_other", label: "Sold Other", tone: "text-purple-700" },
];

function MetricsTable({
  title,
  rows,
  firstCol,
  withSheet,
  highlightLabel,
}: {
  title: string;
  rows: TrackerMetricsRow[];
  firstCol: string;
  withSheet?: boolean;
  highlightLabel?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-200 overflow-hidden">
      <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
        {title}
      </div>
      <div className="overflow-x-auto custom-table-scrollbar">
        <table className="w-full text-xs border-collapse min-w-[1150px]">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[10px] uppercase tracking-wider text-slate-700">
              <th className="py-2 px-3 font-bold text-left sticky left-0 bg-slate-100 z-10 border-r border-slate-200 whitespace-nowrap min-w-[95px]">
                {firstCol}
              </th>
              {COLS.map((c) => (
                <th key={c.key} className={`py-2 px-2 font-bold whitespace-nowrap ${c.money ? "text-right" : "text-center"} ${c.tone ?? ""}`}>
                  {c.label}
                </th>
              ))}
              {withSheet && <th className="py-2 px-2 font-bold text-center whitespace-nowrap">Sheet Score</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const current = r.label === highlightLabel;
              const rowBg = r.is_future ? "bg-slate-50/60 text-slate-400" : current ? "bg-emerald-50/60" : "bg-white hover:bg-slate-50";
              const stickyBg = r.is_future ? "bg-slate-50" : current ? "bg-emerald-50" : "bg-white";
              return (
                <tr key={r.label} className={rowBg}>
                  <td className={`py-2 px-3 font-bold sticky left-0 z-10 border-r border-slate-200 whitespace-nowrap ${stickyBg} ${r.is_future ? "" : "text-slate-900"}`}>
                    {r.label}
                    {current && <span className="ml-1 text-[8px] font-extrabold text-emerald-700 bg-emerald-100 px-1 rounded">NOW</span>}
                  </td>
                  {COLS.map((c) => {
                    const v = r[c.key] as number | null | undefined;
                    const text = r.is_future
                      ? "–"
                      : v === null || v === undefined
                        ? c.blankWhenNull ? "-" : "0"
                        : c.money ? fmtTaka(v) : fmtNum(v);
                    return (
                      <td
                        key={c.key}
                        className={`py-2 px-2 whitespace-nowrap font-semibold ${c.money ? "text-right" : "text-center"} ${r.is_future ? "" : c.tone ?? "text-slate-800"}`}
                      >
                        {text}
                      </td>
                    );
                  })}
                  {withSheet && (
                    <td className="py-2 px-2 text-center font-bold text-slate-800">
                      {r.sheet_score !== null && r.sheet_score !== undefined ? sc(r.sheet_score) : "-"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Collection plan ──────────────────────────────────────────────────── */

const STATUS_TONE: Record<string, string> = {
  HP: "bg-rose-100 text-rose-800 border-rose-200",
  P: "bg-amber-100 text-amber-800 border-amber-200",
  FUP: "bg-sky-100 text-sky-800 border-sky-200",
  NI: "bg-slate-100 text-slate-700 border-slate-200",
  NR: "bg-slate-100 text-slate-700 border-slate-200",
};

function PlanTable({ t }: { t: EmployeeTracker }) {
  const tot = t.plan_totals;
  return (
    <div className="rounded-lg border border-slate-200 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border-b border-slate-200">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
          <Wallet className="h-3.5 w-3.5 text-emerald-700" />
          Monthly Probable Collection Plan — {tot.count} client(s)
        </span>
        <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">Paid {fmtTaka(tot.paid)}</span>
          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">Unpaid {fmtTaka(tot.unpaid)}</span>
          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">Expected {fmtTaka(tot.expected)}</span>
        </div>
      </div>
      {t.plan_rows.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 font-medium">No collections or commitments due this month.</div>
      ) : (
        <div className="overflow-x-auto custom-table-scrollbar">
          <table className="w-full text-xs border-collapse min-w-[1250px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100 text-[10px] uppercase tracking-wider text-slate-700">
                <th className="py-2 px-3 font-bold text-left sticky left-0 bg-slate-100 z-10 border-r border-slate-200">Customer</th>
                <th className="py-2 px-2 font-bold text-left">Project</th>
                <th className="py-2 px-2 font-bold text-left">Package</th>
                <th className="py-2 px-2 font-bold text-left">Unit</th>
                <th className="py-2 px-2 font-bold text-right text-emerald-700">Paid</th>
                <th className="py-2 px-2 font-bold text-right text-rose-700">Unpaid</th>
                <th className="py-2 px-2 font-bold text-center">Collection Date</th>
                <th className="py-2 px-2 font-bold text-center">Next Date 1</th>
                <th className="py-2 px-2 font-bold text-center">Next Date 2</th>
                <th className="py-2 px-2 font-bold text-center">In / Out</th>
                <th className="py-2 px-2 font-bold text-center">Date-1</th>
                <th className="py-2 px-2 font-bold text-center">Date-2</th>
                <th className="py-2 px-2 font-bold text-center text-emerald-700">New Sales</th>
                <th className="py-2 px-2 font-bold text-right text-purple-700">TB</th>
                <th className="py-2 px-2 font-bold text-right text-sky-700">EMI</th>
                <th className="py-2 px-2 font-bold text-center">Lead</th>
                <th className="py-2 px-2 font-bold text-center">Prob %</th>
                <th className="py-2 px-2 font-bold text-right text-amber-700">Expected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {t.plan_rows.map((r) => (
                <tr key={r.customer_key} className="bg-white hover:bg-slate-50">
                  <td className="py-2 px-3 sticky left-0 bg-white z-10 border-r border-slate-200">
                    <div className="font-bold text-slate-900 uppercase">{r.customer_name}</div>
                    {r.customer_phone && <div className="text-[10px] text-slate-500 font-mono">{r.customer_phone}</div>}
                  </td>
                  <td className="py-2 px-2 text-slate-700">{r.project || "-"}</td>
                  <td className="py-2 px-2 text-slate-700">{r.package_name || "-"}</td>
                  <td className="py-2 px-2 text-slate-700">{r.unit || "-"}</td>
                  <td className="py-2 px-2 text-right font-bold text-emerald-700 whitespace-nowrap">{fmtTaka(r.paid)}</td>
                  <td className="py-2 px-2 text-right font-bold text-rose-700 whitespace-nowrap">{fmtTaka(r.unpaid)}</td>
                  <td className="py-2 px-2 text-center whitespace-nowrap">{fmtDate(r.collection_date)}</td>
                  <td className="py-2 px-2 text-center whitespace-nowrap">{fmtDate(r.next_date_1)}</td>
                  <td className="py-2 px-2 text-center whitespace-nowrap">{fmtDate(r.next_date_2)}</td>
                  <td className="py-2 px-2 text-center">
                    {r.in_out_plan ? (
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${r.in_out_plan === "Outdoor" ? "bg-teal-100 text-teal-800" : "bg-indigo-100 text-indigo-800"}`}>
                        {r.in_out_plan}
                      </span>
                    ) : "-"}
                  </td>
                  <td className="py-2 px-2 text-center whitespace-nowrap">{fmtDate(r.date_1)}</td>
                  <td className="py-2 px-2 text-center whitespace-nowrap">{fmtDate(r.date_2)}</td>
                  <td className="py-2 px-2 text-center font-bold text-emerald-700">{r.is_new_sales ? "✓" : ""}</td>
                  <td className="py-2 px-2 text-right font-semibold text-purple-700 whitespace-nowrap">{r.tb_amount ? fmtTaka(r.tb_amount) : "-"}</td>
                  <td className="py-2 px-2 text-right font-semibold text-sky-700 whitespace-nowrap">{r.emi_amount ? fmtTaka(r.emi_amount) : "-"}</td>
                  <td className="py-2 px-2 text-center">
                    {r.lead_status ? (
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold ${STATUS_TONE[r.lead_status.toUpperCase()] ?? STATUS_TONE.NI}`}>
                        {r.lead_status}
                      </span>
                    ) : "-"}
                  </td>
                  <td className="py-2 px-2 text-center font-bold text-slate-800">
                    {r.prob_pct !== null && r.prob_pct !== undefined ? `${r.prob_pct}%` : "-"}
                  </td>
                  <td className="py-2 px-2 text-right font-extrabold text-amber-700 whitespace-nowrap">{fmtTaka(r.expected)}</td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-extrabold text-slate-900 border-t-2 border-slate-300">
                <td className="py-2 px-3 sticky left-0 bg-slate-100 z-10 border-r border-slate-200 uppercase text-[10px]">Totals</td>
                <td colSpan={3} />
                <td className="py-2 px-2 text-right text-emerald-800 whitespace-nowrap">{fmtTaka(tot.paid)}</td>
                <td className="py-2 px-2 text-right text-rose-800 whitespace-nowrap">{fmtTaka(tot.unpaid)}</td>
                <td colSpan={7} />
                <td className="py-2 px-2 text-right text-purple-800 whitespace-nowrap">{fmtTaka(tot.tb)}</td>
                <td className="py-2 px-2 text-right text-sky-800 whitespace-nowrap">{fmtTaka(tot.emi)}</td>
                <td colSpan={2} />
                <td className="py-2 px-2 text-right text-amber-800 whitespace-nowrap">{fmtTaka(tot.expected)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Employee card ────────────────────────────────────────────────────── */

export const MonthlyTrackerScreen = React.memo(function MonthlyTrackerScreen({
  tracker,
  monthLabel,
  month,
}: {
  tracker: EmployeeTracker;
  monthLabel: string;
  month: string;
}) {
  const h = tracker.header;
  const wr = tracker.weekly_rows;
  const running = wr.find((r, i) => !r.is_future && wr[i + 1]?.is_future);
  const pr = tracker.period_row ?? null; // Daily / Range view
  const cur = pr ?? tracker.monthly_rows[tracker.monthly_rows.length - 1];
  const collected = (cur?.new_sales ?? 0) + (cur?.tb ?? 0) + (cur?.emi ?? 0);
  const goal = pr ? pr.tg : h.monthly_target;
  const achPct = goal > 0 ? Math.round((collected / goal) * 100) : 0;

  return (
    <div className="rounded-xl border border-slate-300 bg-white shadow-xs overflow-hidden">
      {/* Row 1: employee header */}
      <div className="bg-slate-100/90 border-b border-slate-300 py-2.5 px-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">Name:</span>
              <span className="font-extrabold text-slate-900 text-sm">{h.name}</span>
              <span className="ml-1.5 text-[10px] font-mono text-slate-500">#{h.job_id}</span>
            </div>
            <HeaderItem label="TL" value={h.tl_name || "-"} />
            <HeaderItem label="CO" value={h.co_name || "-"} />
            <HeaderItem label="Position" value={h.position} />
            {h.team_name && <HeaderItem label="Group" value={h.team_name} />}
            <HeaderItem label={pr ? "Period" : "Month"} value={monthLabel} />
          </div>
          <Link
            href={`/reports/performance/inputs?month=${month}&employee_id=${h.employee_id}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 shadow-2xs transition"
          >
            <Edit3 className="h-3 w-3 text-emerald-700" />
            <span>Edit Inputs</span>
          </Link>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {/* Row 2: header KPIs */}
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-9 text-[10px]">
          <Box label="FB Lead" value={fmtNum(h.fb_lead)} tone="text-sky-700" />
          <Box label="Fair Lead" value={fmtNum(h.fair_lead)} tone="text-emerald-700" />
          <Box label="Other Lead" value={fmtNum(h.other_lead)} tone="text-purple-700" />
          <Box label="Total Lead" value={fmtNum(h.total_lead)} />
          <Box label="TWD" value={fmtNum(h.twd)} />
          <Box
            label={pr ? "Present (report days)" : "Total Present"}
            value={h.total_present !== null && h.total_present !== undefined ? fmtNum(h.total_present) : "Not set"}
            tone={h.total_present !== null && h.total_present !== undefined ? "text-slate-900" : "text-amber-600"}
          />
          {pr ? (
            <Box label="Period Target" value={fmtTaka(pr.tg)} />
          ) : (
            <Box label="Monthly Target" value={fmtTaka(h.monthly_target)} />
          )}
          <Box label="Collected (NS+TB+EMI)" value={fmtTaka(collected)} tone="text-emerald-700" />
          <Box
            label="Achievement"
            value={`${achPct}%`}
            tone={achPct >= 100 ? "text-emerald-700" : achPct >= 50 ? "text-amber-700" : "text-rose-700"}
          />
        </div>

        {/* Row 3: scores */}
        <ScoreStrip s={tracker.scores} />

        {/* Row 4: EMI / TB / IRTB / CTB */}
        <PortfolioBoxes p={tracker.portfolio} />

        {/* Row 5: tables */}
        <MetricsTable
          title="Monthly Performance & Activity Tracking (last 3 months)"
          rows={pr ? [pr, ...tracker.monthly_rows] : tracker.monthly_rows}
          firstCol={pr ? "Period / Month" : "Month"}
          highlightLabel={pr ? pr.label : tracker.monthly_rows[tracker.monthly_rows.length - 1]?.label}
        />
        {tracker.weekly_rows.length > 0 && (
          <MetricsTable
            title={`Weekly Activities — ${monthLabel}`}
            rows={tracker.weekly_rows}
            firstCol="Checkpoint"
            withSheet
            highlightLabel={running?.label}
          />
        )}
        <PlanTable t={tracker} />

        <p className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <CalendarCheck className="h-3 w-3" />
          {tracker.scores.elapsed_working_days} working day(s) counted • Call target {fmtNum(tracker.scores.call_target)} •
          WP target {fmtNum(tracker.scores.wp_target)} • Expected = (Paid + Unpaid) × Prob%
        </p>
      </div>
    </div>
  );
});
