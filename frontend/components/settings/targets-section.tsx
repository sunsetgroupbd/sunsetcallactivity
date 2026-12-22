"use client";

import { useMemo, useState } from "react";
import { Banknote, Calendar, Edit2, PhoneCall, Plus, Trash2, Users } from "lucide-react";
import { Badge, Button, Card, CardHeader, CardTitle, Modal } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { cn, formatBDT, formatEmployeeId, formatReadableDate, getDhakaToday } from "@/lib/utils";
import { TargetScopePicker, roleOf, type TargetScope } from "@/components/settings/target-scope-picker";
import type { DailyTarget, User } from "@/types";

export type TargetKind = "call" | "sales";
type FieldKey = "dialed_calls_target" | "connected_calls_target" | "sales_target" | "tb_target" | "emi_target";
type Field = { key: FieldKey; label: string; short: string; fallback: number; money: boolean };

const KINDS: Record<
  TargetKind,
  { title: string; hint: string; icon: typeof PhoneCall; monthly: boolean; fields: Field[] }
> = {
  call: {
    title: "Call Targets",
    hint: "Daily dialed & connected calls",
    icon: PhoneCall,
    monthly: false,
    fields: [
      { key: "dialed_calls_target", label: "Dialed Calls", short: "Dialed", fallback: 250, money: false },
      { key: "connected_calls_target", label: "Connected Calls", short: "Connected", fallback: 100, money: false },
    ],
  },
  sales: {
    title: "Sales Targets",
    hint: "New sales, TB & EMI collection",
    icon: Banknote,
    monthly: true,
    fields: [
      { key: "sales_target", label: "New Sales (BDT)", short: "New Sales", fallback: 16667, money: true },
      { key: "tb_target", label: "TB Target (BDT)", short: "TB", fallback: 6667, money: true },
      { key: "emi_target", label: "EMI Target (BDT)", short: "EMI", fallback: 10000, money: true },
    ],
  },
};

const dateOf = (t: DailyTarget) => t.effective_from || t.target_date || "";
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const show = (f: Field, v: number) => (f.money ? formatBDT(v) : v.toLocaleString());

/** One Settings card for one kind of target. Saving or deleting here never touches the other kind. */
export function TargetsSection({
  kind,
  targets,
  employees,
  loading,
  onChanged,
  onStatus,
}: {
  kind: TargetKind;
  targets: DailyTarget[];
  employees: User[];
  loading: boolean;
  onChanged: () => Promise<void>;
  onStatus: (m: { type: "success" | "error"; text: string }) => void;
}) {
  const cfg = KINDS[kind];
  const Icon = cfg.icon;
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const rows = useMemo(
    () =>
      targets
        .filter((t) => cfg.fields.some((f) => num(t[f.key]) !== null))
        .sort((a, b) => {
          if ((a.employee_id == null) !== (b.employee_id == null)) return a.employee_id == null ? -1 : 1;
          return dateOf(b).localeCompare(dateOf(a));
        }),
    [targets, cfg]
  );

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DailyTarget | null>(null);
  const [scope, setScope] = useState<TargetScope>({ mode: "all" });
  const [date, setDate] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [monthly, setMonthly] = useState(false);
  // What the admin typed in Monthly mode, so typing is never rounded away mid-number
  const [monthlyText, setMonthlyText] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteRow, setDeleteRow] = useState<DailyTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fill = (t: DailyTarget | null) =>
    setValues(
      Object.fromEntries(
        cfg.fields.map((f) => {
          const v = t ? num(t[f.key]) : f.fallback;
          return [f.key, v === null ? "" : String(v)];
        })
      )
    );

  const openCreate = () => {
    const today = getDhakaToday();
    setEditing(null);
    setScope({ mode: "all" });
    setDate(today);
    // Start from today's default, so changing one number keeps the rest
    fill(rows.find((t) => t.employee_id == null && dateOf(t) <= today) ?? null);
    setMonthly(false);
    setMonthlyText({});
    setError(null);
    setOpen(true);
  };

  const openEdit = (t: DailyTarget) => {
    setEditing(t);
    setDate(dateOf(t) || getDhakaToday());
    fill(t);
    setMonthly(false);
    setMonthlyText({});
    setError(null);
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = !editing && scope.mode === "pick" ? scope.ids : null;
    if (picked && picked.length === 0) {
      setError("Pick at least one employee, or choose All employees.");
      return;
    }
    const effDate = date || getDhakaToday();
    const payload: Partial<DailyTarget> = { effective_from: effDate };
    for (const f of cfg.fields) {
      const v = values[f.key];
      payload[f.key] = v ? (f.money ? parseFloat(v) : parseInt(v, 10)) : null;
    }
    if (cfg.fields.every((f) => payload[f.key] == null)) {
      setError("Enter at least one target.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await api.settings.updateTarget(editing.id, payload, kind);
        onStatus({ type: "success", text: `${cfg.title.replace(/s$/, "")} updated.` });
      } else {
        await api.settings.createTargetsBulk({ ...payload, employee_ids: picked, kind });
        onStatus({
          type: "success",
          text: picked
            ? `${cfg.title.replace(/s$/, "")} saved for ${picked.length} employee${picked.length > 1 ? "s" : ""}.`
            : `${cfg.title.replace(/s$/, "")} saved for all employees.`,
        });
      }
      setOpen(false);
      await onChanged();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Failed to save target. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteRow) return;
    setDeleting(true);
    try {
      await api.settings.deleteTarget(deleteRow.id, kind);
      setDeleteRow(null);
      onStatus({ type: "success", text: `${cfg.title.replace(/s$/, "")} removed.` });
      await onChanged();
    } catch (err: unknown) {
      onStatus({ type: "error", text: err instanceof ApiError ? err.message : "Failed to delete target." });
    } finally {
      setDeleting(false);
    }
  };

  const scopeLabel = (t: DailyTarget) => {
    if (t.employee_id == null) return <Badge variant="neutral" className="text-[10px]">All employees</Badge>;
    const emp = empById.get(t.employee_id);
    if (!emp) return <span className="text-xs font-semibold text-slate-700">Employee {formatEmployeeId(t.employee_id)}</span>;
    const role = roleOf(emp);
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Users className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
        <span className="min-w-0 truncate text-xs font-bold text-slate-900">{emp.full_name}</span>
        <span className="rounded border border-slate-200 bg-slate-100 px-1 font-mono text-[9px] font-bold text-slate-700">
          {formatEmployeeId(emp.id)}
        </span>
        <span className={cn("rounded border px-1.5 text-[9px] font-bold", role.cls)}>{role.label}</span>
      </span>
    );
  };

  const actions = (t: DailyTarget) => (
    <div className="flex shrink-0 items-center gap-1">
      <button
        onClick={() => openEdit(t)}
        className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
        title="Edit"
      >
        <Edit2 className="h-3.5 w-3.5" />
      </button>
      <button
        onClick={() => setDeleteRow(t)}
        className="rounded-lg border border-rose-200 bg-rose-50/70 p-1.5 text-rose-500 transition-colors hover:bg-rose-100 hover:text-rose-700"
        title="Delete"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const inputCls =
    "w-full rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-green-600";

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-sm font-bold text-slate-900 sm:text-base">
            <Icon className="h-4 w-4 text-emerald-700" />
            {cfg.title}
          </CardTitle>
          <p className="mt-0.5 text-[11px] text-slate-500 sm:text-xs">{cfg.hint}</p>
        </div>
        <Button variant="primary" size="sm" onClick={openCreate} className="shrink-0">
          <Plus className="mr-1 h-3.5 w-3.5" />
          Set Target
        </Button>
      </CardHeader>

      {loading ? (
        <div className="py-8 text-center text-xs text-slate-400">Loading targets...</div>
      ) : rows.length === 0 ? (
        <div className="mx-3 mb-4 rounded-xl border border-slate-200/80 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500 sm:mx-5">
          <p className="font-semibold text-slate-700">No {cfg.title.toLowerCase()} set</p>
          <p className="text-[11px] text-slate-400">Built-in defaults are used until you set one.</p>
        </div>
      ) : (
        <>
          {/* Phone: cards */}
          <div className="space-y-2.5 p-3 md:hidden">
            {rows.map((t) => (
              <div key={t.id} className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {scopeLabel(t)}
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                      <Calendar className="h-3 w-3 text-slate-400" />
                      From {dateOf(t) ? formatReadableDate(dateOf(t)) : "—"}
                    </div>
                  </div>
                  {actions(t)}
                </div>
                <div className={cn("grid gap-2 border-t border-slate-100 pt-2.5", cfg.fields.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
                  {cfg.fields.map((f) => {
                    const v = num(t[f.key]);
                    return (
                      <div key={f.key} className="min-w-0 rounded-lg border border-slate-200/70 bg-slate-50/70 p-2">
                        <div className="truncate text-[10px] font-semibold uppercase text-slate-500">{f.short}</div>
                        <div className="truncate text-xs font-bold text-slate-900">{v === null ? "—" : show(f, v)}</div>
                        <div className="truncate text-[10px] text-slate-400">{v === null ? "" : `~${show(f, v * 30)}/mo`}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop: table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/70 text-[11px] font-semibold text-slate-700">
                  <th className="px-4 py-2.5">For</th>
                  <th className="px-3 py-2.5">From</th>
                  {cfg.fields.map((f) => (
                    <th key={f.key} className="px-3 py-2.5 text-right">
                      {f.short} <span className="font-normal text-slate-400">/day</span>
                    </th>
                  ))}
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((t) => (
                  <tr key={t.id} className="transition-colors hover:bg-slate-50">
                    <td className="px-4 py-3">{scopeLabel(t)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-600">
                      {dateOf(t) ? formatReadableDate(dateOf(t)) : "—"}
                    </td>
                    {cfg.fields.map((f) => {
                      const v = num(t[f.key]);
                      return (
                        <td key={f.key} className="px-3 py-3 text-right font-semibold text-slate-900">
                          {v === null ? (
                            "—"
                          ) : (
                            <>
                              <div>{show(f, v)}</div>
                              <div className="text-[10px] font-normal text-slate-500">~{show(f, v * 30)}/mo</div>
                            </>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-3">
                      <div className="flex justify-end">{actions(t)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${cfg.title.replace(/s$/, "")}` : `Set ${cfg.title.replace(/s$/, "")}`}
        description={cfg.hint}
      >
        <form onSubmit={submit} className="space-y-4">
          {error && <div className="rounded border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</div>}

          {cfg.monthly && (
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs font-semibold">
              {[false, true].map((m) => (
                <button
                  key={String(m)}
                  type="button"
                  onClick={() => {
                    setMonthly(m);
                    setMonthlyText({});
                  }}
                  className={cn(
                    "flex-1 rounded-md px-3 py-1 text-center transition-all",
                    monthly === m ? "bg-white font-bold text-emerald-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  {m ? "Monthly" : "Daily"}
                </button>
              ))}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-700">Target for</label>
            {editing ? (
              <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">{scopeLabel(editing)}</div>
            ) : (
              <TargetScopePicker employees={employees} value={scope} onChange={setScope} />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-700">Starts from</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            <p className="self-end pb-2 text-[11px] leading-snug text-slate-500">
              Applies from this date until a newer one is set.
            </p>
          </div>

          <div className={cn("grid gap-3", cfg.fields.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
            {cfg.fields.map((f) => {
              const daily = values[f.key] ?? "";
              const shown = monthly
                ? monthlyText[f.key] ?? (daily ? String(Math.round(parseFloat(daily) * 30)) : "")
                : daily;
              return (
                <div key={f.key} className="min-w-0">
                  <label className="mb-1 block truncate text-xs font-semibold uppercase tracking-wider text-slate-700">
                    {f.label}
                  </label>
                  <input
                    type="number"
                    min="0"
                    inputMode="numeric"
                    placeholder={`e.g. ${monthly ? f.fallback * 30 : f.fallback}`}
                    value={shown}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (monthly) setMonthlyText((prev) => ({ ...prev, [f.key]: v }));
                      setValues((prev) => ({
                        ...prev,
                        // monthly ÷ 30, kept to 2 decimals so the month total stays right
                        [f.key]: monthly && v ? String(Math.round((parseFloat(v) / 30) * 100) / 100) : v,
                      }));
                    }}
                    className={inputCls}
                  />
                  <span className="mt-0.5 block text-[10px] text-slate-500">
                    {daily ? (monthly ? `~ ${show(f, Number(daily))}/day` : `~ ${show(f, Number(daily) * 30)}/mo`) : ""}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              Save
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={deleteRow !== null}
        onClose={() => setDeleteRow(null)}
        title={`Delete ${cfg.title.replace(/s$/, "").toLowerCase()}?`}
        description={deleteRow?.employee_id == null ? "All employees" : empById.get(deleteRow.employee_id)?.full_name}
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Only the {kind === "call" ? "call" : "sales"} numbers are removed. The{" "}
            {kind === "call" ? "sales" : "call"} target stays as it is.
          </p>
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
            <Button variant="outline" size="sm" onClick={() => setDeleteRow(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" loading={deleting} onClick={confirmDelete}>
              Delete
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
