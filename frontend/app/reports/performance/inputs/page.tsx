"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Save, ShieldAlert } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Button, Skeleton } from "@/components/ui";
import {
  TrackerEmployeeSelect,
  currentDhakaMonth,
  useTrackerEmployees,
} from "@/components/reports/tracker-employee-select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { PERFORMANCE_HELP } from "@/lib/performance-glossary";
import type {
  CheckpointInputValues,
  ClientPlanInputValues,
  MonthlyInputValues,
  TrackerInputsResponse,
} from "@/types/monthly-tracker";

const TITLE = "Performance Inputs";
const SUBTITLE = "Values the system cannot calculate from employee entries";

type MonthlyKey = keyof MonthlyInputValues;

const MONTHLY_GROUPS: { title: string; fields: { key: MonthlyKey; label: string; autoKey?: keyof TrackerInputsResponse["auto"] }[] }[] = [
  {
    title: "Attendance",
    fields: [{ key: "total_present", label: "Total Present (days)" }],
  },
  {
    title: "EMI",
    fields: [
      { key: "emi_client", label: "EMI Client", autoKey: "emi_client" },
      { key: "emi_monthly", label: "EMI Monthly (amount due)" },
      { key: "emi_irregular", label: "EMI Irregular (clients)" },
      { key: "emi_irregular_amount", label: "EMI Irregular Amount" },
    ],
  },
  {
    title: "TB — Token to Booking",
    fields: [
      { key: "tb_cl_qnty", label: "TB-CL-QNTY (clients)", autoKey: "tb_cl_qnty" },
      { key: "tb_sh_qnty", label: "TB-SH-QNTY (shares)" },
      { key: "tb_sh_price", label: "TB-SH-P (price)" },
      { key: "tb_sh_col", label: "TB-SH-Col (collection)", autoKey: "tb_sh_col" },
    ],
  },
  {
    title: "IRTB — Irregular TB",
    fields: [
      { key: "irtb_cl_qnty", label: "IRTB-CL-QNTY" },
      { key: "irtb_cl_sh_price", label: "IRTB-CL-SH-P (price)" },
      { key: "irtb_sh_col", label: "IRTB-SH-Col" },
    ],
  },
  {
    title: "CTB — Cancel TB",
    fields: [
      { key: "ctb_cl_qnty", label: "CTB-CL-QNTY" },
      { key: "ctb_cl_sh_price", label: "CTB-CL-SH-P (price)" },
      { key: "ctb_sh_col", label: "CTB-SH-Col" },
    ],
  },
];

const inputCls =
  "h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs focus:outline-none focus:ring-2 focus:ring-green-600";

function toNum(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export default function PerformanceInputsPage() {
  const { user, loading: authLoading, isAdmin, isSubAdmin } = useAuth();
  const canAccess = Boolean(isAdmin || isSubAdmin);
  const employees = useTrackerEmployees();

  const [month, setMonth] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [twdInput, setTwdInput] = useState("");
  const [twdInfo, setTwdInfo] = useState<{ twd: number; isDefault: boolean } | null>(null);
  const [data, setData] = useState<TrackerInputsResponse | null>(null);
  const [monthly, setMonthly] = useState<MonthlyInputValues>({});
  const [checkpoints, setCheckpoints] = useState<CheckpointInputValues[]>([]);
  const [planRows, setPlanRows] = useState<ClientPlanInputValues[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("month");
    setMonth(m && /^\d{4}-\d{2}$/.test(m) ? m : currentDhakaMonth());
    setEmployeeId(params.get("employee_id") || "");
  }, []);

  const applyResponse = (res: TrackerInputsResponse) => {
    setData(res);
    setMonthly(res.monthly);
    setCheckpoints(res.checkpoints);
    setPlanRows(res.plan_rows);
    setTwdInfo({ twd: res.twd, isDefault: res.twd_is_default });
    setTwdInput(res.twd_is_default ? "" : String(res.twd));
  };

  const load = useCallback(async () => {
    if (!month || !employeeId) {
      setData(null);
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      applyResponse(await api.monthlyTracker.getInputs(month, Number(employeeId)));
    } catch (err) {
      setMessage({ type: "err", text: err instanceof ApiError ? err.message : "Failed to load inputs." });
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [month, employeeId]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  const saveTwd = async () => {
    if (!month) return;
    const n = twdInput.trim() === "" ? null : Number(twdInput);
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 31)) {
      setMessage({ type: "err", text: "TWD must be a whole number between 1 and 31 (blank = default 26)." });
      return;
    }
    try {
      const res = await api.monthlyTracker.saveTwd(month, n);
      setTwdInfo({ twd: res.twd, isDefault: res.twd_is_default });
      setTwdInput(res.twd_is_default ? "" : String(res.twd));
      setMessage({ type: "ok", text: `TWD for ${month} saved: ${res.twd}${res.twd_is_default ? " (default)" : ""}.` });
    } catch (err) {
      setMessage({ type: "err", text: err instanceof ApiError ? err.message : "Failed to save TWD." });
    }
  };

  const save = async () => {
    if (!data) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.monthlyTracker.saveInputs({
        month: data.month,
        employee_id: data.employee_id,
        monthly,
        checkpoints,
        plan_rows: planRows.map((r) => ({
          ...r,
          date_1: r.date_1 || null,
          date_2: r.date_2 || null,
          collection_date: r.collection_date || null,
        })),
      });
      applyResponse(res);
      setMessage({ type: "ok", text: `Inputs saved for ${res.employee_name} (${res.month}).` });
    } catch (err) {
      setMessage({ type: "err", text: err instanceof ApiError ? err.message : "Failed to save inputs." });
    } finally {
      setSaving(false);
    }
  };

  const updateCheckpoint = (idx: number, key: "sheet_score" | "hold" | "cancel", v: string) => {
    setCheckpoints((prev) => prev.map((c, i) => (i === idx ? { ...c, [key]: toNum(v) } : c)));
  };

  const updatePlan = (idx: number, key: keyof ClientPlanInputValues, v: string) => {
    setPlanRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [key]: v === "" ? null : v } : r)));
  };

  if (authLoading || !user) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <Skeleton className="h-96 w-full" />
      </DashboardLayout>
    );
  }

  if (!canAccess) {
    return (
      <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
        <div className="mx-auto max-w-md py-16 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-600 mb-3" />
          <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
          <p className="text-sm text-slate-600">Only Administrators and Sub-Administrators can edit performance inputs.</p>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title={TITLE} subtitle={SUBTITLE}>
      <div className="space-y-4">
        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
          <Link href={`/reports/performance?month=${month}${employeeId ? `&employee_id=${employeeId}` : ""}`}>
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back to Performance Report
            </Button>
          </Link>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 rounded-md border border-slate-300 px-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-green-600"
          />
          <TrackerEmployeeSelect employees={employees} value={employeeId} onChange={setEmployeeId} />
          <div className="w-full sm:w-auto sm:ml-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
            <label className="text-[11px] font-bold text-slate-700">TWD ({month})</label>
            <input
              type="number"
              min={1}
              max={31}
              value={twdInput}
              placeholder={twdInfo ? String(twdInfo.twd) : "26"}
              onChange={(e) => setTwdInput(e.target.value)}
              className="h-8 w-16 rounded border border-slate-300 px-2 text-xs"
            />
            <Button size="sm" variant="secondary" onClick={saveTwd}>
              Save TWD
            </Button>
            <span className="text-[10px] text-slate-500">applies to all employees • blank = 26</span>
          </div>
        </div>

        {message && (
          <div
            className={`rounded-lg border p-3 text-sm ${
              message.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {message.text}
          </div>
        )}

        {!employeeId ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Select an employee to enter their performance values.
          </div>
        ) : loading || !data ? (
          <Skeleton className="h-[500px] w-full" />
        ) : (
          <>
            {/* Monthly manual fields */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="mb-1 text-sm font-bold text-slate-900">Monthly values — {data.employee_name}</h2>
              <p className="mb-3 text-[11px] text-slate-500">
                Leave a box blank to use the automatic value (shown in grey where one exists). EMI Regular = EMI
                Client − EMI Irregular, and Dues = Price − Collection, are calculated for you. EMI Collected this
                month (auto): <strong>{nf.format(data.auto.emi_collected)}</strong>.
              </p>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                {MONTHLY_GROUPS.map((g) => (
                  <div key={g.title} className="rounded-lg border border-slate-100 bg-slate-50/60 p-3">
                    <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">{g.title}</h3>
                    <div className="space-y-2">
                      {g.fields.map((f) => (
                        <label key={f.key} className="block" title={PERFORMANCE_HELP[f.key]}>
                          <span
                            className={`text-[11px] font-semibold text-slate-600 ${
                              PERFORMANCE_HELP[f.key] ? "cursor-help underline decoration-dotted decoration-slate-400 underline-offset-2" : ""
                            }`}
                          >
                            {f.label}
                          </span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={monthly[f.key] ?? ""}
                            placeholder={f.autoKey ? `auto: ${nf.format(data.auto[f.autoKey])}` : ""}
                            onChange={(e) => setMonthly((p) => ({ ...p, [f.key]: toNum(e.target.value) }))}
                            className={inputCls}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Checkpoints */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="mb-1 text-sm font-bold text-slate-900">Weekly checkpoints</h2>
              <p className="mb-3 text-[11px] text-slate-500">
                Sheet Score (0–10) is given by admin at each checkpoint; the monthly Sheet Score is their average.
                Hold and Cancel are cumulative counts up to that checkpoint.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-left text-[11px] font-bold text-slate-700">
                      <th className="border border-slate-200 px-2 py-1.5">Checkpoint</th>
                      <th className="border border-slate-200 px-2 py-1.5">Sheet Score (0–10)</th>
                      <th className="border border-slate-200 px-2 py-1.5">Hold</th>
                      <th className="border border-slate-200 px-2 py-1.5">Cancel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checkpoints.map((c, i) => (
                      <tr key={c.checkpoint_day}>
                        <td className="border border-slate-200 px-2 py-1 font-semibold">{c.label}</td>
                        <td className="border border-slate-200 px-2 py-1">
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.5}
                            value={c.sheet_score ?? ""}
                            onChange={(e) => updateCheckpoint(i, "sheet_score", e.target.value)}
                            className={inputCls}
                          />
                        </td>
                        <td className="border border-slate-200 px-2 py-1">
                          <input
                            type="number"
                            min={0}
                            value={c.hold ?? ""}
                            onChange={(e) => updateCheckpoint(i, "hold", e.target.value)}
                            className={inputCls}
                          />
                        </td>
                        <td className="border border-slate-200 px-2 py-1">
                          <input
                            type="number"
                            min={0}
                            value={c.cancel ?? ""}
                            onChange={(e) => updateCheckpoint(i, "cancel", e.target.value)}
                            className={inputCls}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Client plan */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="mb-1 text-sm font-bold text-slate-900">Probable collection plan — client details</h2>
              <p className="mb-3 text-[11px] text-slate-500">
                Clients come automatically from this month&apos;s collections and commitments. Fill in project,
                package, unit and the visit plan.
              </p>
              {planRows.length === 0 ? (
                <p className="text-xs text-slate-500">No collections or commitments for this employee this month.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-left text-[11px] font-bold text-slate-700">
                        <th className="border border-slate-200 px-2 py-1.5">Client</th>
                        <th className="border border-slate-200 px-2 py-1.5 text-right">Paid</th>
                        <th className="border border-slate-200 px-2 py-1.5 text-right">Unpaid</th>
                        <th className="border border-slate-200 px-2 py-1.5">Project</th>
                        <th className="border border-slate-200 px-2 py-1.5">Package</th>
                        <th className="border border-slate-200 px-2 py-1.5">Unit</th>
                        <th className="border border-slate-200 px-2 py-1.5">In / Out Plan</th>
                        <th className="border border-slate-200 px-2 py-1.5">Date-1</th>
                        <th className="border border-slate-200 px-2 py-1.5">Date-2</th>
                      </tr>
                    </thead>
                    <tbody>
                      {planRows.map((r, i) => (
                        <tr key={r.customer_key}>
                          <td className="border border-slate-200 px-2 py-1 font-semibold uppercase">{r.customer_name}</td>
                          <td className="border border-slate-200 px-2 py-1 text-right font-mono">{nf.format(r.paid)}</td>
                          <td className="border border-slate-200 px-2 py-1 text-right font-mono">{nf.format(r.unpaid)}</td>
                          {(["project", "package_name", "unit"] as const).map((k) => (
                            <td key={k} className="border border-slate-200 px-1 py-1">
                              <input
                                type="text"
                                value={r[k] ?? ""}
                                maxLength={k === "unit" ? 80 : 150}
                                onChange={(e) => updatePlan(i, k, e.target.value)}
                                className={inputCls}
                              />
                            </td>
                          ))}
                          <td className="border border-slate-200 px-1 py-1">
                            <select
                              value={r.in_out_plan ?? ""}
                              onChange={(e) => updatePlan(i, "in_out_plan", e.target.value)}
                              className={inputCls}
                            >
                              <option value="">—</option>
                              <option value="Indoor">Indoor</option>
                              <option value="Outdoor">Outdoor</option>
                            </select>
                          </td>
                          {(["date_1", "date_2"] as const).map((k) => (
                            <td key={k} className="border border-slate-200 px-1 py-1">
                              <input
                                type="date"
                                value={r[k] ?? ""}
                                onChange={(e) => updatePlan(i, k, e.target.value)}
                                className={inputCls}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="flex justify-end">
              <Button onClick={save} loading={saving}>
                <Save className="mr-1 h-4 w-4" /> Save Inputs
              </Button>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
