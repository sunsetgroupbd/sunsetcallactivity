"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Printer, ArrowLeft } from "lucide-react";
import { api } from "@/lib/api";
import { ExecutiveCollectionReportResponse, ExecutiveCollectionRow } from "@/types";
import { getDhakaToday, safeBackOrNavigate } from "@/lib/utils";
import { ECColumn, ECMode, formatECCell, getECColumns } from "@/lib/executive-collection";

function PrintContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [dateParam, setDateParam] = useState<string>("");
  const [reportData, setReportData] =
    useState<ExecutiveCollectionReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [orientation, setOrientation] = useState<"landscape" | "portrait">("landscape");

  useEffect(() => {
    let style = document.getElementById("sunset-print-orientation-style") as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement("style");
      style.id = "sunset-print-orientation-style";
      document.head.appendChild(style);
    }
    const isLand = orientation === "landscape";
    style.textContent = `
      @page {
        size: ${isLand ? "297mm 210mm" : "210mm 297mm"} !important;
        size: ${isLand ? "A4 landscape" : "A4 portrait"} !important;
        margin: ${isLand ? "6mm 5mm 6mm 5mm" : "8mm 6mm 8mm 6mm"} !important;
      }
      @page landscape-page {
        size: 297mm 210mm !important;
        size: A4 landscape !important;
        margin: 6mm 5mm 6mm 5mm !important;
      }
      @page portrait-page {
        size: 210mm 297mm !important;
        size: A4 portrait !important;
        margin: 8mm 6mm 8mm 6mm !important;
      }
      @media print {
        @page {
          size: ${isLand ? "297mm 210mm" : "210mm 297mm"} !important;
          size: ${isLand ? "A4 landscape" : "A4 portrait"} !important;
          margin: ${isLand ? "6mm 5mm 6mm 5mm" : "8mm 6mm 8mm 6mm"} !important;
        }
        html, body {
          page: ${isLand ? "landscape-page" : "portrait-page"} !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .print-page-sheet {
          page: ${isLand ? "landscape-page" : "portrait-page"} !important;
        }
      }
    `;

    return () => {
      const el = document.getElementById("sunset-print-orientation-style");
      if (el) el.remove();
    };
  }, [orientation]);

  const teamIdParam = searchParams.get("team_id")
    ? Number(searchParams.get("team_id"))
    : undefined;
  const mode: ECMode = searchParams.get("mode") === "expectation" ? "expectation" : "mtd";
  const expectFrom = searchParams.get("expect_from") || undefined;
  const expectTo = searchParams.get("expect_to") || undefined;

  useEffect(() => {
    const d = searchParams.get("date") || getDhakaToday();
    setDateParam(d);
  }, [searchParams]);

  useEffect(() => {
    if (!dateParam) return;
    (async () => {
      try {
        const data = await api.reports.getExecutiveCollectionReport({
          date: dateParam,
          team_id: teamIdParam,
          expect_from: mode === "expectation" ? expectFrom : undefined,
          expect_to: mode === "expectation" ? expectTo : undefined,
        });
        setReportData(data);
      } catch (err) {
        console.error("Print load error", err);
      } finally {
        setLoading(false);
      }
    })();
  }, [dateParam, teamIdParam, mode, expectFrom, expectTo]);

  const grandTotal = reportData?.grand_total;
  const cols = getECColumns(mode, reportData);

  return (
    <div className="bg-white min-h-screen text-black p-4 font-sans text-[11px] print:p-0">
      {/* Non-printed Controls */}
      <div className="flex items-center justify-between mb-4 print:hidden border-b border-gray-200 pb-3">
        <button
          onClick={() =>
            safeBackOrNavigate(
              `/reports/executive-collection${dateParam ? `?date=${dateParam}` : ""}${teamIdParam ? `&team_id=${teamIdParam}` : ""}`,
              router
            )
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded text-xs font-semibold text-gray-700 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        <div className="flex items-center gap-2">
          {/* Orientation Toggle: Landscape (Default) vs Portrait */}
          <div className="inline-flex items-center rounded-lg border border-gray-300 bg-gray-100 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setOrientation("landscape")}
              className={`px-2.5 py-1 rounded-md transition ${
                orientation === "landscape"
                  ? "bg-white text-emerald-800 shadow-2xs font-bold"
                  : "text-gray-600 hover:text-gray-900"
              }`}
              title="Landscape A4 (Recommended for executive sheet)"
            >
              Landscape (Recommended)
            </button>
            <button
              type="button"
              onClick={() => setOrientation("portrait")}
              className={`px-2.5 py-1 rounded-md transition ${
                orientation === "portrait"
                  ? "bg-white text-emerald-800 shadow-2xs font-bold"
                  : "text-gray-600 hover:text-gray-900"
              }`}
              title="Portrait A4"
            >
              Portrait
            </button>
          </div>

          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-xs font-bold shadow-sm"
          >
            <Printer className="w-4 h-4" /> Print Sheet
          </button>
        </div>
      </div>

      {/* Dynamic Print CSS for Orientation */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @page {
              size: ${orientation === "landscape" ? "297mm 210mm" : "210mm 297mm"} !important;
              size: ${orientation === "landscape" ? "A4 landscape" : "A4 portrait"} !important;
              margin: ${orientation === "landscape" ? "6mm 5mm 6mm 5mm" : "8mm 6mm 8mm 6mm"} !important;
            }
            @page landscape-page {
              size: 297mm 210mm !important;
              size: A4 landscape !important;
              margin: 6mm 5mm 6mm 5mm !important;
            }
            @page portrait-page {
              size: 210mm 297mm !important;
              size: A4 portrait !important;
              margin: 8mm 6mm 8mm 6mm !important;
            }
            @media print {
              @page {
                size: ${orientation === "landscape" ? "297mm 210mm" : "210mm 297mm"} !important;
                size: ${orientation === "landscape" ? "A4 landscape" : "A4 portrait"} !important;
                margin: ${orientation === "landscape" ? "6mm 5mm 6mm 5mm" : "8mm 6mm 8mm 6mm"} !important;
              }
              html, body {
                page: ${orientation === "landscape" ? "landscape-page" : "portrait-page"} !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              .print-page-sheet {
                page: ${orientation === "landscape" ? "landscape-page" : "portrait-page"} !important;
              }
            }
          `,
        }}
      />

      {loading ? (
        <div className="py-20 text-center text-sm font-semibold text-gray-500">
          Loading Executive Collection Sheet...
        </div>
      ) : !reportData ? (
        <div className="py-20 text-center text-sm text-red-500">
          Failed to load report data.
        </div>
      ) : (
        <div className={`print-page-sheet ${orientation === "landscape" ? "print-landscape max-w-[1300px]" : "print-portrait max-w-4xl"} mx-auto w-full`}>
          {/* Header matching the management paper sheet */}
          <div className="text-center mb-3">
            <h1 className="text-xl font-bold uppercase tracking-wider text-black">
              Executive Wise Collection Sheet - {reportData.date_display}
            </h1>
            <p className="text-[11px] font-medium text-gray-600">
              Sunset Group • {mode === "mtd" ? `Month of ${reportData.month_display}` : reportData.expected_label}
            </p>
          </div>

          <table className="w-full border-collapse border border-black text-[10px] leading-tight">
            <thead>
              <tr className="bg-gray-100 border-b border-black font-bold text-center">
                <th className="border border-black py-1.5 px-1 w-8">SL.No</th>
                <th className="border border-black py-1.5 px-2 text-left min-w-[150px]">Team</th>
                <th className="border border-black py-1.5 px-2 text-left min-w-[90px]">Designation</th>
                {cols.map((c) => (
                  <th
                    key={c.key}
                    className={`border border-black py-1.5 px-1.5 ${c.kind === "int" || c.kind === "pct" ? "text-center" : "text-right"}`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportData.teams.map((tGroup) => (
                <React.Fragment key={tGroup.team_id ?? tGroup.team_name}>
                  <tr className="bg-gray-200 font-extrabold border-t-2 border-b border-black">
                    <td colSpan={cols.length + 3} className="border border-black py-1.5 px-2 text-left uppercase text-[11px]">
                      {tGroup.team_name} {tGroup.director_name ? `(${tGroup.director_name})` : ""}
                    </td>
                  </tr>
                  {tGroup.co_groups.map((coGroup, cgIdx) => (
                    <React.Fragment key={coGroup.co_id ?? `cog-${cgIdx}`}>
                      {coGroup.rows.map((row) => (
                        <PrintRow key={row.employee_id ?? `${row.name}-${row.sl_no}`} row={row} cols={cols} />
                      ))}
                      <PrintRow row={coGroup.totals} cols={cols} label="C.O Total" className="bg-gray-100 font-extrabold" />
                    </React.Fragment>
                  ))}
                  <PrintRow row={tGroup.totals} cols={cols} label={tGroup.team_name} className="bg-gray-200 font-black border-y-2 border-black" />
                </React.Fragment>
              ))}
              {grandTotal && (
                <PrintRow row={grandTotal} cols={cols} label="Grand Total" className="bg-gray-300 font-black border-t-2 border-b-4 border-black text-[11px]" />
              )}
            </tbody>
          </table>
          <p className="mt-2 text-[9px] text-gray-500">
            {mode === "mtd"
              ? `Achieved = New Sales (booking + token). Dues = Mgt Given Target ÷ ${reportData.days_in_month} × ${reportData.days_elapsed} − Achieved (negative = ahead of target).`
              : "Expected = commitments due in the window. Achieved = collections reported in the window. Dues = Expected − Achieved."}
          </p>
        </div>
      )}
    </div>
  );
}

function PrintRow({
  row,
  cols,
  label,
  className = "",
}: {
  row: ExecutiveCollectionRow;
  cols: ECColumn[];
  label?: string;
  className?: string;
}) {
  const isTotal = label !== undefined;
  return (
    <tr className={`border-b border-gray-300 ${!isTotal && row.is_manager ? "font-bold bg-gray-50" : ""} ${className}`}>
      <td className="border border-black py-1 px-1 text-center font-mono">{isTotal ? "" : row.sl_no}</td>
      <td className={`border border-black py-1 px-2 ${isTotal ? "text-right uppercase text-[10px]" : "text-left"}`}>
        {label ?? row.name}
      </td>
      <td className="border border-black py-1 px-2 text-left text-[9px]">{isTotal ? "" : row.position}</td>
      {cols.map((c) => (
        <td
          key={c.key}
          className={`border border-black py-1 px-1.5 font-mono whitespace-nowrap ${
            c.kind === "int" || c.kind === "pct" ? "text-center" : "text-right"
          }`}
        >
          {formatECCell(c, row)}
        </td>
      ))}
    </tr>
  );
}

export default function ExecutiveCollectionPrintPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-xs text-gray-500">
          Loading print view...
        </div>
      }
    >
      <PrintContent />
    </Suspense>
  );
}
