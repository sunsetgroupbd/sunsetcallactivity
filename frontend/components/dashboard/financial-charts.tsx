"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { AlertTriangle, CheckCircle2, Download, TrendingUp } from "lucide-react";
import { Card, CardContent, Skeleton } from "@/components/ui";
import { FinancialTrendResponse } from "@/types";
import { api } from "@/lib/api";
import { formatBDT } from "@/lib/utils";

interface FinancialChartsProps {
  startDate: string;
  endDate: string;
  employeeId?: number | "all";
}

/** ৳ in lakh / crore so big amounts read at a glance (৳ 6.80 Cr, ৳ 12.5 L); small ones stay exact */
function compactBDT(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `৳ ${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `৳ ${(n / 1e5).toFixed(a >= 1e6 ? 1 : 2)} L`;
  return formatBDT(n);
}

/** Cash received as a share of promises; nothing promised = "—" */
function cashVsPromise(cash: number, promised: number): string {
  return promised > 0 ? `${Math.round((cash / promised) * 100)}%` : "—";
}

export function FinancialCharts({ startDate, endDate, employeeId }: FinancialChartsProps) {
  const [data, setData] = useState<FinancialTrendResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  // 7D / 14D / All for Collections vs Commitments
  const [timeWindow, setTimeWindow] = useState<"all" | "14d" | "7d">("all");

  // PNG download states & DOM refs
  const [downloadingCollections, setDownloadingCollections] = useState(false);
  const [downloadingPace, setDownloadingPace] = useState(false);
  const collectionsSvgRef = useRef<SVGSVGElement | null>(null);
  const paceGaugeSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let active = true;
    if (!startDate || !endDate) return;

    setLoading(true);
    setError(null);

    const empParam = employeeId && employeeId !== "all" ? Number(employeeId) : undefined;
    api.dashboard
      .getFinancialTrend({
        start_date: startDate,
        end_date: endDate,
        employee_id: empParam,
      })
      .then((res) => {
        if (active) {
          setData(res);
        }
      })
      .catch((err) => {
        if (active) {
          console.error("Failed to load financial trend data:", err);
          setError("Failed to load trend analytics.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [startDate, endDate, employeeId]);

  // Chart calculation metrics
  const rawTrendPoints = useMemo(() => data?.trend || [], [data]);

  // Windowed points based on 7D / 14D / All preset
  const trendPoints = useMemo(() => {
    if (!rawTrendPoints.length) return [];
    if (timeWindow === "7d") return rawTrendPoints.slice(-7);
    if (timeWindow === "14d") return rawTrendPoints.slice(-14);
    return rawTrendPoints;
  }, [rawTrendPoints, timeWindow]);

  const maxDailyValue = useMemo(() => {
    if (!trendPoints.length) return 100000;
    let max = 0;
    for (const pt of trendPoints) {
      if (pt.actual_collection_bdt > max) max = pt.actual_collection_bdt;
      if (pt.commitments_bdt > max) max = pt.commitments_bdt;
    }
    return max > 0 ? max : 100000;
  }, [trendPoints]);

  const maxCumulativeValue = useMemo(() => {
    if (!trendPoints.length) return 100000;
    let max = 0;
    for (const pt of trendPoints) {
      if (pt.cumulative_collection_bdt > max) max = pt.cumulative_collection_bdt;
    }
    return max > 0 ? max : 100000;
  }, [trendPoints]);

  // Gauge calculations
  const gaugePercent = useMemo(() => {
    if (!data || !data.monthly_target_bdt) return 0;
    return Math.min(100, Math.max(0, data.monthly_pace_pct));
  }, [data]);

  const expectedGaugePercent = useMemo(() => {
    if (!data) return 0;
    return Math.min(100, Math.max(0, data.expected_pace_pct));
  }, [data]);

  const arcRadius = 68;
  const arcCircumference = Math.PI * arcRadius;
  const filledDashoffset = arcCircumference * (1 - gaugePercent / 100);

  const getPaceBadge = (status?: string) => {
    if (status === "ahead_of_pace") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">
          <CheckCircle2 className="w-3 h-3" /> Ahead of pace
        </span>
      );
    }
    if (status === "on_pace") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-700">
          <TrendingUp className="w-3 h-3" /> On pace
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700">
        <AlertTriangle className="w-3 h-3" /> Behind pace
      </span>
    );
  };

  const chartWidth = 600;
  const chartHeight = 195;

  // ── PNG Download: Collections vs Commitments ─────────────────────────────
  const handleDownloadCollectionsPng = async () => {
    if (!collectionsSvgRef.current || !data) return;
    setDownloadingCollections(true);
    try {
      const svg = collectionsSvgRef.current;
      const serializer = new XMLSerializer();
      let svgString = serializer.serializeToString(svg);

      if (!svgString.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
        svgString = svgString.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
      }

      const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
      const URL = window.URL || window.webkitURL || window;
      const blobURL = URL.createObjectURL(svgBlob);

      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = reject;
        img.src = blobURL;
      });

      const canvas = document.createElement("canvas");
      const width = 1200;
      const height = 720;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // 1. Background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      // 2. Header Banner
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, width, 120);

      ctx.fillStyle = "#10b981";
      ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
      ctx.fillText("SUNSET GROUP • FINANCIAL ANALYTICS", 40, 36);

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
      ctx.fillText("Collections vs. Commitments", 40, 72);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "14px system-ui, -apple-system, sans-serif";
      const scopeLabel = employeeId && employeeId !== "all" ? `Employee ID: ${employeeId}` : "All Staff";
      ctx.fillText(`Period: ${startDate} to ${endDate}  •  Scope: ${scopeLabel}`, 40, 98);

      // Legend in Header
      ctx.fillStyle = "#059669";
      ctx.fillRect(width - 360, 58, 14, 14);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "13px system-ui, -apple-system, sans-serif";
      ctx.fillText("Cash Received", width - 338, 70);

      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(width - 220, 58, 14, 14);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText("Commitment", width - 198, 70);

      ctx.fillStyle = "#2563eb";
      ctx.fillRect(width - 95, 64, 18, 3);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText("Cum.", width - 70, 70);

      // 3. Draw Chart SVG
      const chartMarginX = 40;
      const chartMarginY = 140;
      const chartDrawWidth = width - 80;
      const chartDrawHeight = 420;
      ctx.drawImage(img, chartMarginX, chartMarginY, chartDrawWidth, chartDrawHeight);
      URL.revokeObjectURL(blobURL);

      // 4. Bottom Summary Banner
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 580, width, 140);
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 580);
      ctx.lineTo(width, 580);
      ctx.stroke();

      // Card 1: Cash Collected
      ctx.fillStyle = "#475569";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("TOTAL CASH COLLECTED", 60, 618);
      ctx.fillStyle = "#047857";
      ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
      ctx.fillText(formatBDT(data.total_actual_collection_bdt), 60, 655);

      // Card 2: Promises Recorded
      ctx.fillStyle = "#475569";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("TOTAL PROMISES RECORDED", 460, 618);
      ctx.fillStyle = "#b45309";
      ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
      ctx.fillText(formatBDT(data.total_commitments_bdt), 460, 655);

      // Card 3: Conversion Rate
      ctx.fillStyle = "#475569";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("COLLECTION CONVERSION", 860, 618);
      ctx.fillStyle = "#1d4ed8";
      ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
      const convRate =
        data.total_commitments_bdt > 0
          ? `${Math.round((data.total_actual_collection_bdt / data.total_commitments_bdt) * 100)}%`
          : "—";
      ctx.fillText(convRate, 860, 655);

      // Watermark
      ctx.fillStyle = "#94a3b8";
      ctx.font = "11px system-ui, -apple-system, sans-serif";
      const dateStr = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
      ctx.fillText(`Sunset ERP • Exported ${dateStr}`, width - 210, 700);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const dlUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = dlUrl;
        a.download = `collections-vs-commitments_${startDate}_to_${endDate}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(dlUrl);
      }, "image/png");
    } catch (e) {
      console.error("Failed to export Collections chart as PNG", e);
    } finally {
      setDownloadingCollections(false);
    }
  };

  // ── PNG Download: Monthly Target Pace ──────────────────────────────────
  const handleDownloadPacePng = async () => {
    if (!paceGaugeSvgRef.current || !data) return;
    setDownloadingPace(true);
    try {
      const svg = paceGaugeSvgRef.current;
      const serializer = new XMLSerializer();
      let svgString = serializer.serializeToString(svg);
      if (!svgString.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
        svgString = svgString.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
      }

      const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
      const URL = window.URL || window.webkitURL || window;
      const blobURL = URL.createObjectURL(svgBlob);

      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = reject;
        img.src = blobURL;
      });

      const canvas = document.createElement("canvas");
      const width = 800;
      const height = 820;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      // Header banner
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, width, 110);

      ctx.fillStyle = "#10b981";
      ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
      ctx.fillText("SUNSET GROUP • TARGET TRACKING", 40, 36);

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
      ctx.fillText("Monthly Target Pace & Forecast", 40, 70);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "14px system-ui, -apple-system, sans-serif";
      ctx.fillText(`Period: ${startDate} to ${endDate}`, 40, 95);

      // Big KPI Callout
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 34px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(formatBDT(data.month_to_date_collected_bdt), width / 2, 165);

      ctx.fillStyle = "#64748b";
      ctx.font = "14px system-ui, -apple-system, sans-serif";
      ctx.fillText(`MTD Collections • Monthly Target: ${formatBDT(data.monthly_target_bdt)}`, width / 2, 192);

      // Draw Gauge Arc SVG centered
      const gaugeWidth = 320;
      const gaugeHeight = 170;
      ctx.drawImage(img, (width - gaugeWidth) / 2, 215, gaugeWidth, gaugeHeight);
      URL.revokeObjectURL(blobURL);

      // Gauge % inside
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 38px system-ui, -apple-system, sans-serif";
      ctx.fillText(`${data.monthly_pace_pct}%`, width / 2, 290);
      ctx.fillStyle = "#64748b";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("ACHIEVED", width / 2, 310);

      // Month progress card
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(40, 410, width - 80, 75);
      ctx.strokeStyle = "#e2e8f0";
      ctx.strokeRect(40, 410, width - 80, 75);

      ctx.textAlign = "left";
      ctx.fillStyle = "#334155";
      ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
      ctx.fillText(`Day ${data.days_elapsed} of ${data.days_in_month}`, 60, 435);
      ctx.textAlign = "right";
      ctx.fillText(`${data.days_remaining} days remaining`, width - 60, 435);

      // Progress bar
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(60, 448, width - 120, 10);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(60, 448, ((width - 120) * Math.min(100, data.expected_pace_pct)) / 100, 10);

      ctx.textAlign = "left";
      ctx.fillStyle = "#64748b";
      ctx.font = "12px system-ui, -apple-system, sans-serif";
      ctx.fillText(`Month Elapsed: ${data.expected_pace_pct}%`, 60, 473);
      ctx.textAlign = "right";
      ctx.fillText(`Expected: ${data.expected_pace_pct}%`, width - 60, 473);

      // Metric Tiles (Current Rate, Required Rate)
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(40, 505, 345, 85);
      ctx.strokeRect(40, 505, 345, 85);
      ctx.textAlign = "left";
      ctx.fillStyle = "#64748b";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("CURRENT DAILY RUN RATE", 60, 532);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 22px system-ui, -apple-system, sans-serif";
      ctx.fillText(`${formatBDT(data.daily_current_run_rate_bdt)} /day`, 60, 565);

      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(415, 505, 345, 85);
      ctx.strokeRect(415, 505, 345, 85);
      ctx.fillStyle = "#64748b";
      ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
      ctx.fillText("REQUIRED DAILY RUN RATE", 435, 532);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 22px system-ui, -apple-system, sans-serif";
      ctx.fillText(`${formatBDT(data.daily_run_rate_needed_bdt)} /day`, 435, 565);

      // Forecast Bar
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(40, 610, width - 80, 65);
      ctx.strokeRect(40, 610, width - 80, 65);
      ctx.fillStyle = "#1e40af";
      ctx.font = "bold 14px system-ui, -apple-system, sans-serif";
      ctx.fillText("Projected Month-End Finish:", 60, 648);
      ctx.textAlign = "right";
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        `${formatBDT(data.projected_month_end_bdt)} (${data.projected_achievement_pct}%)`,
        width - 60,
        648
      );

      // Watermark
      ctx.textAlign = "left";
      ctx.fillStyle = "#94a3b8";
      ctx.font = "11px system-ui, -apple-system, sans-serif";
      const dateStr = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
      ctx.fillText(`Sunset ERP • Exported ${dateStr}`, 40, 790);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const dlUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = dlUrl;
        a.download = `monthly-target-pace_${startDate}_to_${endDate}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(dlUrl);
      }, "image/png");
    } catch (e) {
      console.error("Failed to export Pace chart as PNG", e);
    } finally {
      setDownloadingPace(false);
    }
  };

  const hasData = !loading && !error && !!data;
  const mtd = data?.month_to_date_collected_bdt ?? 0;
  const tone =
    data?.pace_status === "ahead_of_pace" ? "#059669" : data?.pace_status === "on_pace" ? "#0d9488" : "#e11d48";
  const hovered = hoveredIndex !== null ? trendPoints[hoveredIndex] : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
      {/* ── 1. Monthly target pace ─────────────────────────────────────────── */}
      <Card className="lg:col-span-4 border border-slate-200 shadow-2xs bg-white rounded-xl overflow-hidden">
        <CardHeaderBar
          title="Monthly Target"
          subtitle="Collections this month"
          onDownload={handleDownloadPacePng}
          downloading={downloadingPace}
          disabled={!hasData}
        />

        <CardContent className="px-4 pb-4 pt-1">
          {loading ? (
            <div className="py-6 space-y-3">
              <Skeleton className="h-24 w-24 rounded-full mx-auto" />
              <Skeleton className="h-4 w-36 mx-auto" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : error ? (
            <div className="py-6 text-center text-xs text-rose-600 font-medium">{error}</div>
          ) : !data ? null : (
            <div className="space-y-4">
              {/* Collected so far, out of the target */}
              <div>
                <div
                  className="text-2xl font-bold text-slate-900 tracking-tight tabular-nums"
                  title={formatBDT(mtd)}
                >
                  {compactBDT(mtd)}
                </div>
                <div className="text-xs text-slate-500" title={formatBDT(data.monthly_target_bdt)}>
                  of {compactBDT(data.monthly_target_bdt)} target
                </div>
              </div>

              {/* Gauge: filled = achieved, tick = where we should be today */}
              <div className="relative flex flex-col items-center">
                <svg ref={paceGaugeSvgRef} viewBox="0 0 180 95" className="w-44 overflow-visible">
                  <path
                    d="M 22 88 A 68 68 0 0 1 158 88"
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth="13"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 22 88 A 68 68 0 0 1 158 88"
                    fill="none"
                    stroke={tone}
                    strokeWidth="13"
                    strokeLinecap="round"
                    strokeDasharray={arcCircumference}
                    strokeDashoffset={filledDashoffset}
                    className="transition-all duration-700 ease-out"
                  />
                  {expectedGaugePercent > 0 && expectedGaugePercent < 100 && (() => {
                    const angle = (expectedGaugePercent * Math.PI) / 100;
                    return (
                      <line
                        x1={90 - 59 * Math.cos(angle)}
                        y1={88 - 59 * Math.sin(angle)}
                        x2={90 - 77 * Math.cos(angle)}
                        y2={88 - 77 * Math.sin(angle)}
                        stroke="#0f172a"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    );
                  })()}
                </svg>
                <div className="absolute top-9 flex flex-col items-center pointer-events-none">
                  <span className="text-2xl font-bold text-slate-900 leading-none tabular-nums">
                    {data.monthly_pace_pct}%
                  </span>
                  <span className="text-[10px] text-slate-500 font-medium mt-1">achieved</span>
                </div>
                <div className="mt-2 flex flex-col items-center gap-1 text-center">
                  {mtd > 0 ? (
                    <>
                      {getPaceBadge(data.pace_status)}
                      <span className="text-[11px] text-slate-500">
                        Expected by today: <b className="text-slate-700">{data.expected_pace_pct}%</b>
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] text-slate-500">No collections recorded this month yet.</span>
                  )}
                </div>
              </div>

              {/* Days */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>
                    Day <b className="text-slate-800">{data.days_elapsed}</b> of {data.days_in_month}
                  </span>
                  <span>{data.days_remaining} days left</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full rounded-full bg-slate-400" style={{ width: `${Math.min(100, data.expected_pace_pct)}%` }} />
                </div>
              </div>

              {/* Rates and forecast */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200">
                <Stat label="Daily average" value={data.daily_current_run_rate_bdt} />
                <Stat label="Needed / day" value={data.daily_run_rate_needed_bdt} />
                <Stat label="Month-end" value={data.projected_month_end_bdt} note={`${data.projected_achievement_pct}% of target`} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── 2. Collections vs commitments ──────────────────────────────────── */}
      <Card className="lg:col-span-8 border border-slate-200 shadow-2xs bg-white rounded-xl overflow-hidden">
        <CardHeaderBar
          title="Collections vs Commitments"
          subtitle="Cash received and promises recorded each day"
          onDownload={handleDownloadCollectionsPng}
          downloading={downloadingCollections}
          disabled={!hasData}
        >
          <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {(["7d", "14d", "all"] as const).map((tw) => (
              <button
                key={tw}
                type="button"
                onClick={() => {
                  setTimeWindow(tw);
                  setHoveredIndex(null);
                }}
                className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                  timeWindow === tw ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {tw === "all" ? "All" : tw.toUpperCase()}
              </button>
            ))}
          </div>
        </CardHeaderBar>

        <CardContent className="px-4 pb-4 pt-1">
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 mb-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" /> Cash
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" /> Commitment
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-blue-600" /> Running total
            </span>
          </div>

          {loading ? (
            <div className="py-8">
              <Skeleton className="h-44 w-full" />
            </div>
          ) : error ? (
            <div className="py-10 text-center text-xs text-rose-600 font-medium">{error}</div>
          ) : trendPoints.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">No collections or commitments in this period.</div>
          ) : (
            <div className="space-y-3">
              <svg
                ref={collectionsSvgRef}
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                className="w-full h-48 sm:h-52 overflow-visible bg-white select-none"
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {[0, 0.5, 1].map((ratio) => {
                  const y = 165 - ratio * 135;
                  return (
                    <g key={ratio}>
                      <line x1="45" y1={y} x2={chartWidth - 10} y2={y} stroke="#f1f5f9" strokeWidth="1" />
                      <text x="40" y={y + 3} textAnchor="end" fill="#94a3b8" fontSize="9">
                        {compactBDT(maxDailyValue * ratio)}
                      </text>
                    </g>
                  );
                })}

                {trendPoints.length > 1 && (
                  <path
                    d={`M ${trendPoints
                      .map((pt, idx) => {
                        const x = 55 + (idx / (trendPoints.length - 1)) * (chartWidth - 75);
                        const y = 165 - (pt.cumulative_collection_bdt / maxCumulativeValue) * 135;
                        return `${x},${y}`;
                      })
                      .join(" L ")}`}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                )}

                {trendPoints.map((pt, idx) => {
                  const count = trendPoints.length;
                  const slot = (chartWidth - 70) / Math.max(1, count);
                  const barWidth = Math.min(18, Math.max(3, slot * 0.32));
                  const centerX = 55 + (count <= 1 ? (chartWidth - 70) / 2 : (idx / (count - 1)) * (chartWidth - 75));
                  const actualH = (pt.actual_collection_bdt / maxDailyValue) * 135;
                  const commitH = (pt.commitments_bdt / maxDailyValue) * 135;
                  const isHovered = hoveredIndex === idx;
                  const showLabel = count <= 14 || idx % Math.ceil(count / 10) === 0 || idx === count - 1;

                  return (
                    <g
                      key={pt.date}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIndex(idx)}
                      onClick={() => setHoveredIndex(isHovered ? null : idx)}
                    >
                      <rect x={centerX - slot / 2} y={20} width={slot} height={150} fill={isHovered ? "#f1f5f9" : "transparent"} />
                      <rect
                        x={centerX - barWidth - 1}
                        y={165 - actualH}
                        width={barWidth}
                        height={Math.max(1, actualH)}
                        rx="1.5"
                        fill={isHovered ? "#047857" : "#059669"}
                      />
                      <rect
                        x={centerX + 1}
                        y={165 - commitH}
                        width={barWidth}
                        height={Math.max(1, commitH)}
                        rx="1.5"
                        fill={isHovered ? "#d97706" : "#fbbf24"}
                      />
                      {count > 1 && (
                        <circle
                          cx={centerX}
                          cy={165 - (pt.cumulative_collection_bdt / maxCumulativeValue) * 135}
                          r={isHovered ? 4 : 2}
                          fill="#2563eb"
                          stroke="#ffffff"
                          strokeWidth="1.5"
                        />
                      )}
                      {showLabel && (
                        <text
                          x={centerX}
                          y="184"
                          textAnchor="middle"
                          fill={isHovered ? "#0f172a" : "#94a3b8"}
                          fontSize="9"
                          fontWeight={isHovered ? "bold" : "normal"}
                        >
                          {pt.label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Selected day (tap / hover) */}
              <div className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                {hovered ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-semibold text-slate-900">{hovered.label}</span>
                    <span>
                      Cash <b className="text-emerald-700">{formatBDT(hovered.actual_collection_bdt)}</b>
                    </span>
                    <span>
                      Commitment <b className="text-amber-700">{formatBDT(hovered.commitments_bdt)}</b>
                    </span>
                    <span>
                      Running total <b className="text-blue-700">{formatBDT(hovered.cumulative_collection_bdt)}</b>
                    </span>
                  </div>
                ) : (
                  <span className="text-slate-400">Tap or point at a day to see its numbers.</span>
                )}
              </div>

              {/* Period totals */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200">
                <Stat label="Cash collected" value={data?.total_actual_collection_bdt ?? 0} valueClass="text-emerald-700" />
                <Stat label="Commitments" value={data?.total_commitments_bdt ?? 0} valueClass="text-amber-700" />
                <div className="px-3 py-2 min-w-0">
                  <div className="text-[10px] font-medium text-slate-500 truncate">Cash vs commitments</div>
                  <div className="text-sm sm:text-base font-bold text-slate-900 truncate tabular-nums">
                    {cashVsPromise(data?.total_actual_collection_bdt ?? 0, data?.total_commitments_bdt ?? 0)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Card title row: white, title + one-line subtitle, extra controls, PNG download */
function CardHeaderBar({
  title,
  subtitle,
  onDownload,
  downloading,
  disabled,
  children,
}: {
  title: string;
  subtitle: string;
  onDownload: () => void;
  downloading: boolean;
  disabled: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2 px-4 pt-3.5 pb-2">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {children}
        <button
          type="button"
          onClick={onDownload}
          disabled={downloading || disabled}
          title="Download as PNG image"
          aria-label="Download as PNG image"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:opacity-40"
        >
          <Download className={`h-3.5 w-3.5 ${downloading ? "animate-pulse" : ""}`} />
        </button>
      </div>
    </div>
  );
}

/** One figure in a divided strip; full amount on hover */
function Stat({
  label,
  value,
  note,
  valueClass = "text-slate-900",
}: {
  label: string;
  value: number;
  note?: string;
  valueClass?: string;
}) {
  return (
    <div className="px-3 py-2 min-w-0" title={formatBDT(value)}>
      <div className="text-[10px] font-medium text-slate-500 truncate">{label}</div>
      <div className={`text-sm sm:text-base font-bold truncate tabular-nums ${valueClass}`}>{compactBDT(value)}</div>
      {note && <div className="text-[10px] text-slate-500 truncate">{note}</div>}
    </div>
  );
}
