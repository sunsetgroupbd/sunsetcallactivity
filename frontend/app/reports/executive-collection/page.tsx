"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import Link from "next/link";
import {
  FileSpreadsheet,
  Calendar,
  Filter,
  Printer,
  Download,
  RefreshCw,
  LayoutGrid,
  Table as TableIcon,
  ChevronDown,
  ChevronUp,
  Layers,
  CalendarRange,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Card, CardHeader, CardTitle, CardContent, Button, Skeleton } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { ExecutiveCollectionReportResponse, ExecutiveCollectionRow, Team } from "@/types";
import { formatCurrencyBDT, getDhakaToday } from "@/lib/utils";
import {
  ECColumn,
  ECMode,
  buildECCsv,
  formatECCell,
  getECColumns,
  isAhead,
} from "@/lib/executive-collection";

const TITLE = "Executive Wise Collection Sheet";
const SUBTITLE =
  "Directorate and Team-wise breakdown with Management Target, Month-to-date Collection, and Dues";

type RowVariant = "member" | "manager" | "co" | "team" | "grand";

const VARIANT_STYLE: Record<RowVariant, { tr: string; sticky: string; cell: string }> = {
  member: { tr: "border-b border-slate-200 text-slate-700 bg-white hover:bg-slate-50", sticky: "bg-white", cell: "border-slate-200" },
  manager: { tr: "border-b border-slate-200 font-bold text-slate-900 bg-slate-50", sticky: "bg-slate-50", cell: "border-slate-200" },
  co: { tr: "bg-slate-200 border-b-2 border-slate-300 font-extrabold text-slate-900", sticky: "bg-slate-200", cell: "border-slate-300" },
  team: { tr: "bg-slate-300 border-y-2 border-slate-400 font-black text-slate-950", sticky: "bg-slate-300", cell: "border-slate-400" },
  grand: { tr: "bg-slate-800 text-white font-black border-t-2 border-slate-900 text-xs", sticky: "bg-slate-800", cell: "border-slate-700" },
};

function toneClass(col: ECColumn, variant: RowVariant, row: ExecutiveCollectionRow): string {
  const dark = variant === "grand";
  if (col.kind === "dues") {
    if (isAhead(col, row)) return dark ? "text-emerald-300" : "text-emerald-700";
    return dark ? "text-rose-300" : "text-rose-700";
  }
  if (col.tone === "achieved") return dark ? "text-emerald-300" : "text-emerald-900 bg-emerald-50/60";
  if (col.tone === "expected") return dark ? "text-amber-200" : "text-amber-900 bg-amber-50/60";
  if (col.tone === "total") return dark ? "text-emerald-300" : "text-slate-950 bg-slate-100/70";
  return "";
}

function SheetRow({
  row,
  cols,
  variant,
  label,
}: {
  row: ExecutiveCollectionRow;
  cols: ECColumn[];
  variant: RowVariant;
  label?: string;
}) {
  const s = VARIANT_STYLE[variant];
  const isTotal = variant === "co" || variant === "team" || variant === "grand";
  return (
    <tr className={`${s.tr} transition-colors`}>
      <td className={`sticky left-0 z-10 ${s.sticky} py-1.5 px-2 border-r ${s.cell} text-center font-mono`}>
        {isTotal ? "" : row.sl_no}
      </td>
      <td
        className={`sticky left-10 z-10 ${s.sticky} py-1.5 px-3 border-r-2 ${s.cell} shadow-[2px_0_5px_rgba(0,0,0,0.06)] ${
          isTotal ? "text-right uppercase text-[10px] tracking-wide" : ""
        }`}
      >
        {label ?? row.name}
      </td>
      <td className={`py-1.5 px-2.5 border-r ${s.cell} text-[10px] ${isTotal ? "" : "text-slate-600"}`}>
        {isTotal ? "" : row.position}
      </td>
      {cols.map((c) => (
        <td
          key={c.key}
          className={`py-1.5 px-2.5 border-r ${s.cell} font-mono whitespace-nowrap ${
            c.kind === "int" || c.kind === "pct" ? "text-center" : "text-right"
          } ${toneClass(c, variant, row)}`}
        >
          {formatECCell(c, row)}
        </td>
      ))}
    </tr>
  );
}

function ExecutiveCollectionContent() {
  const [reportDate, setReportDate] = useState<string>("");
  const [mode, setMode] = useState<ECMode>("mtd");
  const [expectFrom, setExpectFrom] = useState<string>("");
  const [expectTo, setExpectTo] = useState<string>("");
  const [selectedTeamId, setSelectedTeamId] = useState<string>("all");
  const [teams, setTeams] = useState<Team[]>([]);
  const [reportData, setReportData] = useState<ExecutiveCollectionReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Initialize date on the client to avoid static prerender issues
  useEffect(() => {
    setReportDate(getDhakaToday());
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setViewMode("cards");
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setTeams(await api.teams.list());
      } catch (e) {
        console.error("Failed to load teams for report filter:", e);
      }
    })();
  }, []);

  const fetchReport = useCallback(async () => {
    if (!reportDate) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.reports.getExecutiveCollectionReport({
        date: reportDate,
        team_id: selectedTeamId === "all" ? undefined : Number(selectedTeamId),
        expect_from: expectFrom || undefined,
        expect_to: expectTo || undefined,
      });
      setReportData(data);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Failed to load Executive Collection report.");
    } finally {
      setLoading(false);
    }
  }, [reportDate, selectedTeamId, expectFrom, expectTo]);

  useEffect(() => {
    if (reportDate) fetchReport();
  }, [fetchReport, reportDate]);

  const toggleGroup = (key: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleExportCSV = () => {
    if (!reportData) return;
    const blob = new Blob(["﻿" + buildECCsv(reportData, mode)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `executive_collection_${mode === "mtd" ? "sheet" : "expectation"}_${reportData.date_display.replace(/\./g, "-")}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const cols = getECColumns(mode, reportData);
  const colCount = cols.length + 3;
  const grandTotal = reportData?.grand_total;
  const shownFrom = expectFrom || reportData?.expect_from || "";
  const shownTo = expectTo || reportData?.expect_to || "";

  const printParams = new URLSearchParams();
  if (reportDate) printParams.set("date", reportDate);
  if (selectedTeamId !== "all") printParams.set("team_id", selectedTeamId);
  printParams.set("mode", mode);
  if (mode === "expectation" && shownFrom) printParams.set("expect_from", shownFrom);
  if (mode === "expectation" && shownTo) printParams.set("expect_to", shownTo);

  const kpis =
    reportData && grandTotal
      ? mode === "mtd"
        ? [
            { label: "Mgt Given Target", value: formatCurrencyBDT(grandTotal.mgt_given_target), sub: `New: ${formatCurrencyBDT(grandTotal.new_mgt_given_target)}`, tone: "slate" },
            { label: "Achieved (New Sales)", value: formatCurrencyBDT(grandTotal.achieved), sub: reportData.date_range_label, tone: "emerald" },
            { label: "Achievement %", value: `${grandTotal.achievement_pct}%`, sub: `Day ${reportData.days_elapsed} of ${reportData.days_in_month}`, tone: "blue" },
            {
              label: grandTotal.dues < 0 ? "Ahead of Pace" : "Dues (Till Date)",
              value: formatCurrencyBDT(Math.abs(grandTotal.dues)),
              sub: "Pro-rata target − achieved",
              tone: grandTotal.dues < 0 ? "emerald" : "rose",
            },
            { label: "EMI Collection", value: formatCurrencyBDT(grandTotal.emi), sub: `Token ${grandTotal.token} • Sold ${grandTotal.sold_share}`, tone: "amber" },
            { label: "Total Collection", value: formatCurrencyBDT(grandTotal.total_collection), sub: "New Sales + EMI", tone: "indigo" },
          ]
        : [
            { label: "Expected", value: formatCurrencyBDT(grandTotal.expected), sub: reportData.expected_label, tone: "amber" },
            { label: "Achieved", value: formatCurrencyBDT(grandTotal.expected_achieved), sub: "Collected in window", tone: "emerald" },
            {
              label: "Achieved %",
              value: grandTotal.expected > 0 ? `${((grandTotal.expected_achieved / grandTotal.expected) * 100).toFixed(1)}%` : "-",
              sub: "Of expected",
              tone: "blue",
            },
            {
              label: grandTotal.expected_dues < 0 ? "Above Expectation" : "Dues",
              value: formatCurrencyBDT(Math.abs(grandTotal.expected_dues)),
              sub: "Expected − achieved",
              tone: grandTotal.expected_dues < 0 ? "emerald" : "rose",
            },
          ]
      : [];

  const toneCard: Record<string, string> = {
    slate: "bg-slate-50 border-slate-200 text-slate-900",
    emerald: "bg-emerald-50/70 border-emerald-200 text-emerald-900",
    blue: "bg-blue-50/70 border-blue-200 text-blue-900",
    rose: "bg-rose-50/70 border-rose-200 text-rose-900",
    amber: "bg-amber-50/70 border-amber-200 text-amber-900",
    indigo: "bg-indigo-50/70 border-indigo-200 text-indigo-900",
  };

  const inputCls =
    "border border-slate-300 rounded px-2 py-1 text-xs font-semibold text-slate-800 focus:ring-1 focus:ring-green-600 focus:outline-none bg-white";

  const segBtn = (active: boolean) =>
    `inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold transition ${
      active ? "bg-white text-emerald-800 shadow-2xs border border-slate-200" : "text-slate-600 hover:text-slate-900"
    }`;

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4">
        {/* Top Control Bar */}
        <Card className="bg-white border-slate-200">
          <CardContent className="p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button type="button" onClick={() => setMode("mtd")} className={segBtn(mode === "mtd")}>
                    Month-to-date
                  </button>
                  <button type="button" onClick={() => setMode("expectation")} className={segBtn(mode === "expectation")}>
                    Expectation
                  </button>
                </div>

                <div className="flex items-center gap-1.5 text-xs text-slate-700">
                  <Calendar className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold">Date:</span>
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => {
                      setReportDate(e.target.value);
                      setExpectFrom("");
                      setExpectTo("");
                    }}
                    className={inputCls}
                  />
                </div>

                <div className="flex items-center gap-1.5 text-xs text-slate-700">
                  <Filter className="w-4 h-4 text-blue-600 shrink-0" />
                  <span className="font-semibold">Team:</span>
                  <select
                    value={selectedTeamId}
                    onChange={(e) => setSelectedTeamId(e.target.value)}
                    className={`${inputCls} min-w-[130px]`}
                  >
                    <option value="all">All Teams</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <Button variant="outline" size="sm" onClick={fetchReport} loading={loading} className="h-7 sm:h-8 text-xs">
                  <RefreshCw className="w-3.5 h-3.5 mr-1" />
                  Refresh
                </Button>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button type="button" onClick={() => setViewMode("table")} className={segBtn(viewMode === "table")}>
                    <TableIcon className="w-3.5 h-3.5" />
                    <span>Table</span>
                  </button>
                  <button type="button" onClick={() => setViewMode("cards")} className={segBtn(viewMode === "cards")}>
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Cards</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleExportCSV}
                    disabled={!reportData || loading}
                    className="h-7 sm:h-8 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300 px-2 sm:px-3"
                  >
                    <Download className="w-3.5 h-3.5 sm:mr-1 text-slate-600" />
                    <span className="hidden sm:inline">Export CSV</span>
                  </Button>

                  <Link href={`/reports/executive-collection/print?${printParams.toString()}`} target="_blank">
                    <Button
                      variant="primary"
                      size="sm"
                      className="h-7 sm:h-8 text-xs bg-emerald-700 hover:bg-emerald-800 font-semibold text-white shadow-xs px-2.5 sm:px-3"
                    >
                      <Printer className="w-3.5 h-3.5 sm:mr-1.5" />
                      <span>Print</span>
                    </Button>
                  </Link>
                </div>
              </div>
            </div>

            {mode === "expectation" && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 pt-2 border-t border-slate-100">
                <CalendarRange className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-semibold">Expectation window:</span>
                <input type="date" value={shownFrom} onChange={(e) => setExpectFrom(e.target.value)} className={inputCls} />
                <span className="text-slate-400">to</span>
                <input type="date" value={shownTo} onChange={(e) => setExpectTo(e.target.value)} className={inputCls} />
                <span className="text-[11px] text-slate-500">
                  Expected = commitments due in this window • Achieved = collections reported in it
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">{error}</div>
        )}

        {/* Summary KPI Cards */}
        {kpis.length > 0 && (
          <div className={`grid grid-cols-2 sm:grid-cols-3 ${kpis.length === 6 ? "lg:grid-cols-6" : "lg:grid-cols-4"} gap-2 sm:gap-3`}>
            {kpis.map((k) => (
              <Card key={k.label} className={`p-2.5 sm:p-3 ${toneCard[k.tone]}`}>
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block truncate">{k.label}</span>
                <span className="text-sm sm:text-base font-extrabold font-mono mt-0.5 block truncate">{k.value}</span>
                <span className="text-[10px] opacity-70 font-semibold truncate block">{k.sub}</span>
              </Card>
            ))}
          </div>
        )}

        {/* VIEW 1: Mobile Cards */}
        {viewMode === "cards" && reportData && (
          <div className="space-y-4">
            {reportData.teams.length === 0 ? (
              <div className="p-8 text-center text-slate-400 bg-white rounded-xl border border-slate-200 text-xs">
                No collection records found.
              </div>
            ) : (
              reportData.teams.map((tGroup) => (
                <div
                  key={tGroup.team_id ?? tGroup.team_name}
                  className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden space-y-3 p-3 sm:p-4"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 bg-slate-50 -mx-3 -mt-3 sm:-mx-4 sm:-mt-4 p-3 sm:p-4">
                    <div>
                      <h2 className="font-extrabold text-slate-900 text-sm sm:text-base flex items-center gap-1.5 uppercase tracking-wide">
                        <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
                        {tGroup.team_name}
                      </h2>
                      {tGroup.director_name && (
                        <p className="text-[11px] text-slate-500 font-medium">Director: {tGroup.director_name}</p>
                      )}
                    </div>
                    <TotalBadge row={tGroup.totals} mode={mode} />
                  </div>

                  <div className="space-y-3 pt-1">
                    {tGroup.co_groups.map((coGroup, cgIdx) => {
                      const groupKey = `${tGroup.team_name}-${coGroup.co_name}-${cgIdx}`;
                      const isCollapsed = !!collapsedGroups[groupKey];
                      return (
                        <div key={groupKey} className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/50">
                          <div
                            onClick={() => toggleGroup(groupKey)}
                            className="p-3 bg-slate-100 hover:bg-slate-200/80 cursor-pointer flex items-center justify-between gap-2 transition"
                          >
                            <div className="flex items-center gap-2">
                              {isCollapsed ? (
                                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                              <div>
                                <span className="font-bold text-slate-900 text-xs block">{coGroup.co_name}</span>
                                <span className="text-[10px] text-slate-500">
                                  {coGroup.co_designation ? `${coGroup.co_designation} • ` : ""}
                                  {coGroup.rows.length} {coGroup.rows.length === 1 ? "member" : "members"}
                                </span>
                              </div>
                            </div>
                            <TotalBadge row={coGroup.totals} mode={mode} />
                          </div>

                          {!isCollapsed && (
                            <div className="p-2 sm:p-3 space-y-2.5">
                              {coGroup.rows.map((row) => (
                                <MemberCard key={row.employee_id ?? `${row.name}-${row.sl_no}`} row={row} cols={cols} />
                              ))}
                              <MemberCard row={coGroup.totals} cols={cols} label="C.O Total" total />
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <MemberCard row={tGroup.totals} cols={cols} label={`${tGroup.team_name} Total`} total />
                  </div>
                </div>
              ))
            )}
            {grandTotal && <MemberCard row={grandTotal} cols={cols} label="Grand Total" total dark />}
          </div>
        )}

        {/* VIEW 2: Spreadsheet Table (sticky header + frozen name column) */}
        {viewMode === "table" && (
          <Card className="border-slate-300 shadow-sm overflow-hidden bg-white isolate">
            <CardHeader className="bg-slate-50 border-b border-slate-200 py-3 px-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0" />
                  <span>
                    {TITLE} - {reportData?.date_display ?? reportDate}
                  </span>
                </CardTitle>
                <span className="text-[11px] text-slate-500 font-medium">
                  {mode === "mtd"
                    ? "Dues = Mgt Target ÷ days in month × days elapsed − Achieved • green dues = ahead of pace"
                    : "Dues = Expected − Achieved • green dues = collected above expectation"}
                </span>
              </div>
              <span className="bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full font-bold text-[10px] sm:text-xs self-start sm:self-auto">
                {mode === "mtd" ? reportData?.date_range_label : reportData?.expected_label}
              </span>
            </CardHeader>

            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-230px)] min-h-[380px] relative">
              <table className="w-full border-collapse text-[11px] font-sans">
                <thead className="sticky top-0 z-20 shadow-xs">
                  <tr className="bg-slate-200 text-slate-800 border-y border-slate-300 uppercase tracking-wider font-extrabold text-[10px]">
                    <th className="sticky top-0 left-0 z-30 bg-slate-200 py-2.5 px-2 border-r border-slate-300 text-center w-10">SL</th>
                    <th className="sticky top-0 left-10 z-30 bg-slate-200 py-2.5 px-3 border-r-2 border-slate-300 shadow-[2px_0_5px_rgba(0,0,0,0.06)] text-left min-w-[170px]">
                      Team / Name
                    </th>
                    <th className="sticky top-0 bg-slate-200 py-2.5 px-2.5 border-r border-slate-300 text-left min-w-[110px]">
                      Designation
                    </th>
                    {cols.map((c) => (
                      <th
                        key={c.key}
                        title={c.hint}
                        className={`sticky top-0 py-2.5 px-2.5 border-r border-slate-300 ${
                          c.kind === "int" || c.kind === "pct" ? "text-center min-w-[60px]" : "text-right min-w-[100px]"
                        } ${
                          c.tone === "achieved"
                            ? "bg-emerald-100 text-emerald-950"
                            : c.tone === "expected"
                            ? "bg-amber-100 text-amber-950"
                            : c.tone === "total"
                            ? "bg-slate-300 text-slate-900"
                            : "bg-slate-200"
                        }`}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {loading && !reportData ? (
                    Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="border-b border-slate-200">
                        <td colSpan={colCount} className="py-3 px-4">
                          <Skeleton className="h-4 w-full" />
                        </td>
                      </tr>
                    ))
                  ) : !reportData || reportData.teams.length === 0 ? (
                    <tr>
                      <td colSpan={colCount} className="py-12 text-center text-slate-400">
                        No collection data found for the selected date and criteria.
                      </td>
                    </tr>
                  ) : (
                    reportData.teams.map((tGroup) => (
                      <React.Fragment key={tGroup.team_id ?? tGroup.team_name}>
                        <tr className="bg-slate-100 border-y-2 border-slate-300 text-slate-900 font-extrabold">
                          <td colSpan={colCount} className="py-2 px-3 text-xs bg-slate-100 sticky left-0 z-10">
                            <span className="uppercase tracking-wide font-black">{tGroup.team_name}</span>
                            {tGroup.director_name && (
                              <span className="text-slate-600 font-semibold ml-2 text-[11px]">
                                (Director: {tGroup.director_name})
                              </span>
                            )}
                          </td>
                        </tr>
                        {tGroup.co_groups.map((coGroup, cgIdx) => (
                          <React.Fragment key={coGroup.co_id ?? `cog-${cgIdx}`}>
                            {coGroup.rows.map((row) => (
                              <SheetRow
                                key={row.employee_id ?? `${row.name}-${row.sl_no}`}
                                row={row}
                                cols={cols}
                                variant={row.is_manager ? "manager" : "member"}
                              />
                            ))}
                            <SheetRow row={coGroup.totals} cols={cols} variant="co" label="C.O Total" />
                          </React.Fragment>
                        ))}
                        <SheetRow row={tGroup.totals} cols={cols} variant="team" label={tGroup.team_name} />
                      </React.Fragment>
                    ))
                  )}
                  {reportData && grandTotal && reportData.teams.length > 0 && (
                    <SheetRow row={grandTotal} cols={cols} variant="grand" label="Grand Total" />
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}

function TotalBadge({ row, mode }: { row: ExecutiveCollectionRow; mode: ECMode }) {
  return (
    <div className="text-right shrink-0">
      <span className="text-xs font-mono font-bold text-emerald-800 block">
        {formatCurrencyBDT(mode === "mtd" ? row.total_collection : row.expected_achieved)}
      </span>
      <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 rounded border border-blue-200">
        {mode === "mtd"
          ? `${row.achievement_pct}% achieved`
          : `of ${formatCurrencyBDT(row.expected)} expected`}
      </span>
    </div>
  );
}

function MemberCard({
  row,
  cols,
  label,
  total,
  dark,
}: {
  row: ExecutiveCollectionRow;
  cols: ECColumn[];
  label?: string;
  total?: boolean;
  dark?: boolean;
}) {
  const box = dark
    ? "bg-slate-900 text-white border-slate-800"
    : total
    ? "bg-slate-200/90 border-slate-300 text-slate-900"
    : row.is_manager
    ? "bg-emerald-50/40 border-emerald-200"
    : "bg-white border-slate-200";
  return (
    <div className={`p-2.5 rounded-lg border ${box}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          {!total && (
            <span className="font-mono text-[10px] font-bold px-1.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
              #{row.sl_no}
            </span>
          )}
          <span className={`text-xs ${total || row.is_manager ? "font-extrabold uppercase" : "font-bold"}`}>
            {label ?? row.name}
          </span>
          {!total && row.is_manager && (
            <span className="text-[9px] font-bold text-emerald-800 bg-emerald-100 px-1.5 rounded uppercase">C.O.</span>
          )}
        </div>
        {!total && row.position && <span className="text-[10px] text-slate-500">{row.position}</span>}
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-center pt-2 mt-2 border-t border-black/5">
        {cols.map((c) => (
          <div key={c.key} className={`p-1 rounded ${dark ? "bg-white/5" : "bg-white/70 border border-slate-100"}`}>
            <span className={`text-[9px] uppercase font-bold block truncate ${dark ? "text-slate-400" : "text-slate-500"}`}>
              {c.label}
            </span>
            <span
              className={`font-mono font-bold text-[11px] ${
                c.kind === "dues"
                  ? isAhead(c, row)
                    ? dark ? "text-emerald-300" : "text-emerald-700"
                    : dark ? "text-rose-300" : "text-rose-700"
                  : ""
              }`}
            >
              {formatECCell(c, row)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ExecutiveCollectionPage() {
  return (
    <Suspense
      fallback={
        <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
          <div className="p-8 text-center text-xs text-slate-500">Loading Executive Collection Sheet...</div>
        </DashboardLayout>
      }
    >
      <ExecutiveCollectionContent />
    </Suspense>
  );
}
