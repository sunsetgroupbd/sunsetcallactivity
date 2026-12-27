"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Calendar, ListChecks, Lock, PenLine, UserPlus, Users } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Alert, Badge, Card, CardContent } from "@/components/ui";
import { SupervisorBar } from "@/components/supervisor-bar";
import { CustomerPicker } from "@/components/meetings/customer-picker";
import { SaleEntryForm, type SaleCustomer } from "@/components/sales/sale-entry-form";
import { DayEntries } from "@/components/sales/day-entries";
import { CommitmentsView, type CommitFilter } from "@/components/sales/commitments-view";
import { isCommit } from "@/components/sales/sales-options";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { cn, formatBDT, formatReadableDate, getDhakaToday } from "@/lib/utils";
import type { CommitmentPipelineResponse, QuickEntryResult, Report, SalesCollectionEntry } from "@/types";

type Tab = "sale" | "emi" | "commitments" | "day";

const TABS: { key: Tab; label: string; short: string; icon: typeof Users; active: string }[] = [
  { key: "sale", label: "New Sale / TB", short: "Sale / TB", icon: Users, active: "bg-emerald-700 text-white" },
  { key: "emi", label: "EMI (Onboarded)", short: "EMI", icon: UserPlus, active: "bg-indigo-600 text-white" },
  { key: "commitments", label: "Promises", short: "Promises", icon: CalendarClock, active: "bg-amber-600 text-white" },
  { key: "day", label: "Day's Entries", short: "Entries", icon: ListChecks, active: "bg-slate-900 text-white" },
];

const sum = (list: SalesCollectionEntry[], test: (c: string) => boolean) => list.filter((e) => test(e.category)).reduce((t, e) => t + (e.amount || 0), 0);

function SalesContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isAdmin, isSubAdmin, canDelete } = useAuth();
  const isSupervisor = isAdmin || isSubAdmin;
  const today = getDhakaToday();

  const paramEmp = searchParams.get("employee_id");
  const paramTab = searchParams.get("tab");
  const [employeeIdState, setEmployeeId] = useState<number | undefined>(paramEmp ? Number(paramEmp) : undefined);
  const employeeId = isSupervisor ? employeeIdState : undefined;
  const [reportDate, setReportDate] = useState(searchParams.get("date") || today);
  const [tab, setTab] = useState<Tab>(paramTab === "pipeline" || paramTab === "commitments" ? "commitments" : paramTab === "day" ? "day" : "sale");

  const [report, setReport] = useState<Report | null>(null);
  const [entries, setEntries] = useState<SalesCollectionEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const [pipeline, setPipeline] = useState<CommitmentPipelineResponse | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [filter, setFilter] = useState<CommitFilter>((searchParams.get("filter") as CommitFilter) || "all");
  const [search, setSearch] = useState(searchParams.get("search") || "");

  const [customer, setCustomer] = useState<SaleCustomer | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [customersKey, setCustomersKey] = useState(0);
  const [editingId, setEditingId] = useState<number | null>(searchParams.get("edit_id") ? Number(searchParams.get("edit_id")) : null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (paramEmp) setEmployeeId(Number(paramEmp));
  }, [paramEmp]);

  const needsEmployee = isSupervisor && !employeeId;
  const isLocked = report?.is_submitted ?? false;
  const canEdit = !isLocked || isAdmin;

  const go = useCallback(
    (next: { date?: string; emp?: number; tab?: Tab }) => {
      const q = new URLSearchParams();
      q.set("date", next.date ?? reportDate);
      const emp = next.emp ?? employeeId;
      if (emp) q.set("employee_id", String(emp));
      const t = next.tab ?? tab;
      if (t !== "sale") q.set("tab", t);
      router.replace(`/sales?${q.toString()}`);
    },
    [reportDate, employeeId, tab, router]
  );

  const loadDay = useCallback(async (date: string, emp?: number) => {
    setLoading(true);
    try {
      let r: Report;
      try {
        r = await api.reports.getByDate(date, emp);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) r = await api.reports.create(date, emp);
        else throw err;
      }
      setReport(r);
      setEntries((await api.sales.get(r.id)).entries || []);
    } catch (err) {
      setStatus({ type: "error", text: err instanceof ApiError ? err.message : "Could not load the day's entries." });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPipeline = useCallback(async () => {
    setPipelineLoading(true);
    try {
      setPipeline(await api.sales.getCommitmentsPipeline({ employee_id: employeeId }));
    } catch {
      // the list stays as it was
    } finally {
      setPipelineLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    if (needsEmployee) return;
    loadDay(reportDate, employeeId);
  }, [reportDate, employeeId, needsEmployee, loadDay]);

  useEffect(() => {
    if (needsEmployee) return;
    loadPipeline();
  }, [loadPipeline, needsEmployee]);

  // a link with edit_id (e.g. from a reminder) scrolls to that promise
  useEffect(() => {
    if (editingId && tab === "commitments" && pipeline) document.getElementById(`commit-${editingId}`)?.scrollIntoView({ block: "center" });
  }, [editingId, tab, pipeline]);

  const totals = useMemo(
    () => ({
      received: sum(entries, (c) => !isCommit(c)),
      promised: sum(entries, isCommit),
      sale: sum(entries, (c) => c === "new_sales_collection"),
      tb: sum(entries, (c) => c === "tb_collection"),
      emi: sum(entries, (c) => c === "emi_collection"),
    }),
    [entries]
  );

  const pick = (c: SaleCustomer) => {
    setCustomer(c);
    setFormKey((k) => k + 1);
    setEditingId(null);
    // phones: the form takes the list's place, start at its top
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const onSaved = (res: QuickEntryResult) => {
    const n = res.entries.length;
    if (res.report_date === reportDate) setEntries((prev) => [...res.entries, ...prev]);
    setStatus({
      type: "success",
      text: `${n} entr${n === 1 ? "y" : "ies"} saved${res.report_date === reportDate ? "" : ` to the report of ${formatReadableDate(res.report_date)}`}.`,
    });
    loadPipeline();
  };

  const onUpdated = (u: SalesCollectionEntry) => {
    setEntries((prev) => prev.map((e) => (e.id === u.id ? u : e)));
    setStatus({ type: "success", text: "Entry updated." });
    loadPipeline();
  };

  const onDeleted = (id: number) => {
    setEntries((prev) => prev.filter((e) => e.id !== id));
    setStatus({ type: "info", text: "Entry deleted." });
    loadPipeline();
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    setCustomer(null);
    setEditingId(null);
    go({ tab: t });
  };

  const dateLabel = reportDate === today ? "today" : formatReadableDate(reportDate);
  const customerTab = tab === "sale" || tab === "emi";

  return (
    <DashboardLayout
      title="Sales & Collection"
      subtitle={isSupervisor ? "Review each executive's sales, TB, EMI and promises" : "Pick the customer, then enter the sale, TB or EMI"}
    >
      <div className="space-y-4 pb-20 sm:pb-6">
        {isSupervisor && (
          <SupervisorBar
            isAdmin={isAdmin}
            isSubAdmin={isSubAdmin}
            selectedEmployeeId={employeeId}
            onSelectEmployee={(id) => {
              setEmployeeId(id);
              setCustomer(null);
              go({ emp: id });
            }}
            reportDate={reportDate}
            report={report}
            onReportUnlocked={setReport}
            currentPage="sales"
          />
        )}

        {/* ── Date + the day's totals ──────────────────────────────────────── */}
        <Card>
          <CardContent className="space-y-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-green-700" />
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => {
                    setReportDate(e.target.value);
                    go({ date: e.target.value });
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-green-600"
                />
              </label>
              {reportDate !== today && (
                <button
                  type="button"
                  onClick={() => {
                    setReportDate(today);
                    go({ date: today });
                  }}
                  className="rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-[11px] font-bold text-green-800 cursor-pointer"
                >
                  Today
                </button>
              )}
              <Badge variant={isLocked ? "success" : "warning"}>{isLocked ? "Submitted" : "Draft"}</Badge>
              {isLocked && (
                <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <Lock className="h-3.5 w-3.5" />
                  {isAdmin ? "Submitted, admin can still change" : "This day is locked"}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {[
                { label: "Received", value: totals.received, cls: "border-emerald-200 bg-emerald-50/60 text-emerald-800" },
                { label: "Promised", value: totals.promised, cls: "border-amber-200 bg-amber-50/60 text-amber-800" },
                { label: "New Sale + TB", value: totals.sale + totals.tb, cls: "border-slate-200 bg-white text-slate-900", hint: `TB ${formatBDT(totals.tb)}` },
                { label: "EMI", value: totals.emi, cls: "border-slate-200 bg-white text-slate-900" },
              ].map((k) => (
                <div key={k.label} className={cn("rounded-xl border px-3 py-2", k.cls)}>
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">{k.label}</div>
                  <div className="text-base font-extrabold tabular-nums sm:text-lg">{loading ? "…" : formatBDT(k.value)}</div>
                  {k.hint && <div className="text-[10px] text-slate-500">{k.hint}</div>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {status && (
          <Alert type={status.type} onDismiss={() => setStatus(null)}>
            {status.text}
          </Alert>
        )}

        {/* ── Tabs (same style as Meetings) ────────────────────────────────── */}
        <div className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 sm:flex sm:items-center sm:gap-2">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = tab === t.key;
            const n = t.key === "commitments" ? pipeline?.total_commitments : t.key === "day" ? entries.length : undefined;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => switchTab(t.key)}
                className={cn(
                  "flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-all sm:flex-1 sm:flex-row sm:gap-1.5 sm:px-3 sm:py-2.5 sm:text-sm cursor-pointer",
                  on ? `${t.active} shadow-sm` : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="max-w-full truncate sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
                {!!n && <span className={cn("hidden rounded-full px-1.5 text-[10px] sm:inline", on ? "bg-white/20" : "bg-slate-100")}>{n}</span>}
              </button>
            );
          })}
        </div>

        {needsEmployee ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            Select an employee above to see their sales and collection.
          </div>
        ) : customerTab ? (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
            {/* customers (hidden on phones while a form is open) */}
            <div className={cn("min-w-0 space-y-3", customer && "hidden lg:block")}>
              <button
                type="button"
                onClick={() => pick({ name: "", phone: "" })}
                className="flex w-full items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-3 py-2.5 text-left text-xs font-bold text-slate-700 hover:border-emerald-500 hover:text-emerald-800 cursor-pointer"
              >
                <PenLine className="h-4 w-4 shrink-0" />
                Customer not in the system? Type the name and phone
              </button>
              <CustomerPicker
                key={tab}
                onboarded={tab === "emi"}
                employeeId={employeeId}
                refreshKey={customersKey}
                select={{ label: tab === "emi" ? "Add EMI" : "Add sale", onSelect: (lead) => pick({ lead, name: lead.name, phone: lead.phone }) }}
              />
            </div>

            {/* the form, or the day's entries while none is open */}
            <div ref={formRef} className="min-w-0 scroll-mt-20 space-y-3 lg:sticky lg:top-20">
              {customer ? (
                <SaleEntryForm
                  key={formKey}
                  customer={customer}
                  onCustomerChange={setCustomer}
                  employeeId={employeeId}
                  defaultDate={reportDate}
                  isSupervisor={isSupervisor}
                  onSaved={onSaved}
                  onClose={() => setCustomer(null)}
                  onOnboarded={() => setCustomersKey((k) => k + 1)}
                />
              ) : (
                <div className="hidden space-y-2 lg:block">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                    Pick a customer on the left to enter {tab === "emi" ? "an EMI" : "a sale or TB"}.
                  </div>
                  <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Entered {dateLabel}</div>
                  <DayEntries
                    compact
                    entries={entries}
                    dateLabel={dateLabel}
                    canEdit={false}
                    canDelete={false}
                    editingId={null}
                    onEdit={() => {}}
                    onUpdated={onUpdated}
                    onDeleted={onDeleted}
                  />
                </div>
              )}
            </div>
          </div>
        ) : tab === "commitments" ? (
          <CommitmentsView
            data={pipeline}
            loading={pipelineLoading}
            filter={filter}
            onFilter={setFilter}
            search={search}
            onSearch={setSearch}
            showEmployee={isSupervisor}
            canEdit={canEdit}
            editingId={editingId}
            onEdit={setEditingId}
            onUpdated={onUpdated}
          />
        ) : (
          <DayEntries
            entries={entries}
            dateLabel={dateLabel}
            canEdit={canEdit}
            canDelete={canDelete}
            editingId={editingId}
            onEdit={setEditingId}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

export default function SalesPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-500">Loading…</div>}>
      <SalesContent />
    </Suspense>
  );
}
