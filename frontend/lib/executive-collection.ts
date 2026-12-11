/**
 * Shared column layout for the Executive Wise Collection Sheet
 * (page table, print sheet and CSV export) — mirrors the management Excel sheet.
 */
import type {
  ExecutiveCollectionReportResponse,
  ExecutiveCollectionRow,
} from "@/types";

export type ECMode = "mtd" | "expectation";

type NumericRowKey = Exclude<
  {
    [K in keyof ExecutiveCollectionRow]-?: ExecutiveCollectionRow[K] extends number ? K : never;
  }[keyof ExecutiveCollectionRow],
  "sl_no" | "employee_id" | undefined
>;

export interface ECColumn {
  key: NumericRowKey;
  label: string;
  kind: "int" | "money" | "pct" | "dues";
  /** visual emphasis in the on-screen sheet */
  tone?: "achieved" | "total" | "expected";
  hint?: string;
}

export function getECColumns(
  mode: ECMode,
  data?: ExecutiveCollectionReportResponse | null
): ECColumn[] {
  const head: ECColumn[] = [
    { key: "client", label: "Client", kind: "int", hint: "Clients (Employees page)" },
    { key: "share", label: "Share", kind: "int", hint: "Shares (Employees page)" },
    {
      key: "new_mgt_given_target",
      label: "New Mgt Given Target",
      kind: "money",
      hint: "Latest monthly New Sales target in effect on the report date",
    },
    {
      key: "mgt_given_target",
      label: "Mgt Given Target",
      kind: "money",
      hint: "Monthly New Sales target in effect at the start of the month",
    },
  ];

  if (mode === "expectation") {
    return [
      ...head,
      {
        key: "expected",
        label: data?.expected_label || "Expected",
        kind: "money",
        tone: "expected",
        hint: "Commitments with promised payment date in this window",
      },
      {
        key: "expected_achieved",
        label: "Achieved",
        kind: "money",
        tone: "achieved",
        hint: "Actual collections reported in this window",
      },
      { key: "expected_dues", label: "Dues", kind: "dues", hint: "Expected − Achieved" },
    ];
  }

  return [
    ...head,
    {
      key: "achieved",
      label: data?.date_range_label || "Achieved",
      kind: "money",
      tone: "achieved",
      hint: "New Sales collected month-to-date",
    },
    { key: "achievement_pct", label: "Achievement %", kind: "pct" },
    {
      key: "dues",
      label: "Dues",
      kind: "dues",
      hint: data
        ? `Mgt Target ÷ ${data.days_in_month} × ${data.days_elapsed} − Achieved (negative = ahead)`
        : "Pro-rata target till date − Achieved",
    },
    { key: "token", label: "Token", kind: "int", hint: "Token-to-Booking customers this month" },
    { key: "sold_share", label: "Sold Share", kind: "int", hint: "Booking / down-payment customers this month" },
    { key: "new_sales", label: "New Sales", kind: "money", hint: "Booking + Token money" },
    { key: "emi", label: "EMI", kind: "money" },
    {
      key: "total_collection",
      label: "Total Collection",
      kind: "money",
      tone: "total",
      hint: "New Sales + EMI (+ Other)",
    },
  ];
}

const numberFmt = new Intl.NumberFormat("en-BD", { maximumFractionDigits: 0 });

/** Sheet-style cell text: plain grouped numbers, "-" for zero. */
export function formatECCell(col: ECColumn, row: ExecutiveCollectionRow): string {
  const v = Number(row[col.key] ?? 0);
  if (col.kind === "pct") return `${v.toFixed(v % 1 === 0 ? 0 : 1)}%`;
  if (!v || Math.abs(v) < 0.5) return "-";
  if (col.kind === "int") return String(v);
  return numberFmt.format(Math.round(v));
}

/** Raw cell value for CSV export. */
export function rawECCell(col: ECColumn, row: ExecutiveCollectionRow): string | number {
  const v = Number(row[col.key] ?? 0);
  if (col.kind === "pct") return `${v}%`;
  if (col.kind === "money" || col.kind === "dues") return Math.round(v * 100) / 100;
  return v;
}

/** Negative dues mean the executive is ahead of target pace. */
export function isAhead(col: ECColumn, row: ExecutiveCollectionRow): boolean {
  return col.kind === "dues" && Number(row[col.key]) < 0;
}

export function buildECCsv(
  data: ExecutiveCollectionReportResponse,
  mode: ECMode
): string {
  const cols = getECColumns(mode, data);
  const header = ["SL.No", "Name", "Designation", ...cols.map((c) => c.label)];
  const lines: (string | number)[][] = [];
  const pad = Array(cols.length + 2).fill("");

  const totalLine = (label: string, r: ExecutiveCollectionRow) => [
    "",
    "",
    label,
    ...cols.map((c) => rawECCell(c, r)),
  ];

  data.teams.forEach((t) => {
    lines.push([`${t.team_name}${t.director_name ? ` (${t.director_name})` : ""}`, ...pad]);
    t.co_groups.forEach((g) => {
      g.rows.forEach((r) => {
        lines.push([r.sl_no ?? "", r.name, r.position, ...cols.map((c) => rawECCell(c, r))]);
      });
      lines.push(totalLine("C.O Total", g.totals));
    });
    lines.push(totalLine(t.team_name, t.totals));
  });
  lines.push(totalLine("Grand Total", data.grand_total));

  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const title = `Executive Wise Collection Sheet - ${data.date_display}`;
  return [esc(title), header.map(esc).join(","), ...lines.map((l) => l.map(esc).join(","))].join("\n");
}
