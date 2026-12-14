"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { safeBackOrNavigate } from "@/lib/utils";
import { MonthlyTrackerSheet } from "@/components/reports/monthly-tracker-sheet";
import { currentDhakaMonth } from "@/components/reports/tracker-employee-select";
import type { MonthlyTrackerResponse } from "@/types/monthly-tracker";

/** Each employee prints on its own A4 landscape page. */
const PRINT_CSS = `
  @page { size: 297mm 210mm; size: A4 landscape; margin: 5mm; }
  @page tracker-landscape { size: 297mm 210mm; size: A4 landscape; margin: 5mm; }
  @media print {
    html, body {
      page: tracker-landscape;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      background: #fff !important;
    }
    .tracker-print-page {
      page: tracker-landscape;
      break-after: page;
      page-break-after: always;
      width: 287mm;
      margin: 0 !important;
      padding: 0 !important;
    }
    .tracker-print-page:last-child { break-after: auto; page-break-after: auto; }
  }
  /* Solid black grid + text so it reads the same on B&W and colour printers */
  .tracker-sheet, .tracker-sheet * { color: #000 !important; }
  .tracker-sheet table { border-collapse: collapse; border: 1.5px solid #000 !important; }
  .tracker-sheet td, .tracker-sheet th { border: 1px solid #000 !important; }
`;

function PrintContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const month = searchParams.get("month") || currentDhakaMonth();
  const employeeId = searchParams.get("employee_id");
  const dateFrom = searchParams.get("date_from") || undefined;
  const dateTo = searchParams.get("date_to") || undefined;

  const [data, setData] = useState<MonthlyTrackerResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.monthlyTracker
      .get(month, employeeId ? Number(employeeId) : undefined, { date_from: dateFrom, date_to: dateTo })
      .then(setData)
      .catch((err) => {
        console.error("Monthly tracker print load error", err);
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [month, employeeId, dateFrom, dateTo]);

  return (
    <div className="bg-white min-h-screen text-black p-4 print:p-0">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      <div className="flex items-center justify-between mb-4 print:hidden border-b border-gray-200 pb-3">
        <button
          onClick={() =>
            safeBackOrNavigate(
              `/reports/performance?month=${month}${employeeId ? `&employee_id=${employeeId}` : ""}`,
              router
            )
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded text-xs font-semibold text-gray-700"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <span className="text-xs text-gray-500">
          A4 Landscape • one page per employee{data ? ` • ${data.trackers.length} page(s)` : ""}
        </span>
        <button
          onClick={() => window.print()}
          disabled={!data}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded text-xs font-bold shadow-sm"
        >
          <Printer className="w-4 h-4" /> Print
        </button>
      </div>

      {loading ? (
        <div className="py-20 text-center text-sm font-semibold text-gray-500">Loading Performance Report...</div>
      ) : !data ? (
        <div className="py-20 text-center text-sm text-red-500">Failed to load report data.</div>
      ) : (
        <div className="space-y-6 print:space-y-0">
          {data.trackers.map((t) => (
            <div
              key={t.header.employee_id}
              className="tracker-print-page mx-auto w-[1122px] max-w-full border border-dashed border-gray-300 p-2 print:border-0"
            >
              <div className="text-center mb-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider">
                  Performance Report | Sunset Group
                </span>
              </div>
              <MonthlyTrackerSheet tracker={t} monthLabel={data.is_partial_period ? data.period_label || data.month_label : data.month_label} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PerformanceReportPrintPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-gray-500">Loading print view...</div>}>
      <PrintContent />
    </Suspense>
  );
}
