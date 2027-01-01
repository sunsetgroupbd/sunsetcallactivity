"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Calendar, ListChecks, MousePointerClick, PenLine, Repeat, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Alert } from "@/components/ui";
import { DayStatus, EmptyState, PageTabs, StatTile, TargetBar, dateInputCls, type TabItem } from "@/components/shared/day-stats";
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

const TABS: TabItem<Tab>[] = [
  { key: "sale", label: "New Sale / TB", short: "Sale / TB", icon: Users },
  { key: "emi", label: "EMI (Onboarded)", short: "EMI", icon: UserPlus },
  { key: "commitments", label: "Promises", short: "Promises", icon: CalendarClock },
  { key: "day", label: "Day's Entries", short: "Entries", icon: ListChecks },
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

  // the day's collection target (with carry-forward), same as the dashboard KPI card
  const [collectionTarget, setCollectionTarget] = useState<number | null>(null);
  useEffect(() => {
    if (needsEmployee) return;
    let live = true;
    api.dashboard
      .getLeaderboard({ start_date: reportDate, end_date: reportDate, employee_id: employeeId })
      .then((res) => {
        if (!live) return;
        const mine = employeeId ? res.rankings.find((r) => r.employee_id === employeeId) : res.rankings[0];
        setCollectionTarget(mine?.collection_target ?? null);
      })
      .catch(() => live && setCollectionTarget(null));
    return () => {
      live = false;
    };
  }, [reportDate, employeeId, needsEmployee]);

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
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-emerald-700" />
              <input
                type="date"
                value={reportDate}
                onChange={(e) => {
                  setReportDate(e.target.value);
                  go({ date: e.target.value });
                }}
                className={dateInputCls}
                aria-label="Report date"
              />
            </label>
            {reportDate !== today && (
              <button
                type="button"
                onClick={() => {
                  setReportDate(today);
                  go({ date: today });
                }}
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Today
              </button>
            )}
            <DayStatus locked={isLocked} note={isAdmin ? "Submitted · admin can edit" : "Submitted · locked"} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
            <StatTile icon={Wallet} tone="emerald" label="Received" value={formatBDT(totals.received)} loading={loading}>
              <TargetBar done={totals.received} target={collectionTarget} format={formatBDT} />
            </StatTile>
            <StatTile icon={CalendarClock} tone="amber" label="Promised" value={formatBDT(totals.promised)} loading={loading} note="Will pay later" />
            <StatTile
              icon={TrendingUp}
              tone="sky"
              label="New Sale + TB"
              value={formatBDT(totals.sale + totals.tb)}
              loading={loading}
              note={`TB ${formatBDT(totals.tb)}`}
            />
            <StatTile icon={Repeat} tone="indigo" label="EMI" value={formatBDT(totals.emi)} loading={loading} />
          </div>
        </div>

        {status && (
          <Alert type={status.type} onDismiss={() => setStatus(null)}>
            {status.text}
          </Alert>
        )}

        <PageTabs
          tabs={TABS.map((t) => ({
            ...t,
            count: t.key === "commitments" ? pipeline?.total_commitments : t.key === "day" ? entries.length : undefined,
          }))}
          value={tab}
          onChange={switchTab}
        />

        {needsEmployee ? (
          <EmptyState icon={Users} title="Select an employee" text="Choose an executive above to see their sales and collection." />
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
                  <EmptyState
                    icon={MousePointerClick}
                    title={tab === "emi" ? "Pick a customer to add an EMI" : "Pick a customer to add a sale or TB"}
                    text="Choose from the list on the left, or type a new customer's name and phone."
                  />
                  <div className="px-1 pt-1 text-xs font-semibold text-slate-500">Entered {dateLabel}</div>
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
