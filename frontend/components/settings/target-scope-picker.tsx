"use client";

import { useMemo, useState } from "react";
import { Check, Search, Users } from "lucide-react";
import { cn, formatEmployeeId } from "@/lib/utils";
import type { User, UserRole } from "@/types";

export type TargetScope = { mode: "all" } | { mode: "pick"; ids: number[] };

const ROLE: Record<UserRole, { label: string; cls: string }> = {
  tl: { label: "TL", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  co: { label: "CO", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  employee: { label: "Exec", cls: "bg-slate-50 text-slate-600 border-slate-200" },
  sub_admin: { label: "Sub-Admin", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  admin: { label: "Admin", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};
export const roleOf = (e: User) => ROLE[e.role] ?? ROLE.employee;

/**
 * Who a new target is for: everyone (the default target) or picked employees,
 * one or many. Pick by name / ID search, a whole team at once, or one by one.
 */
export function TargetScopePicker({
  employees,
  value,
  onChange,
}: {
  employees: User[];
  value: TargetScope;
  onChange: (v: TargetScope) => void;
}) {
  const [q, setQ] = useState("");
  const picked = useMemo(() => new Set(value.mode === "pick" ? value.ids : []), [value]);
  const active = useMemo(
    () => employees.filter((e) => e.is_active !== false).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [employees]
  );

  const teams = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const e of active) {
      if (!e.team_name) continue;
      m.set(e.team_name, [...(m.get(e.team_name) ?? []), e.id]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [active]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^#/, "");
    if (!s) return active;
    return active.filter(
      (e) =>
        e.full_name.toLowerCase().includes(s) ||
        String(e.id).includes(s) ||
        (e.team_name ?? "").toLowerCase().includes(s) ||
        roleOf(e).label.toLowerCase() === s
    );
  }, [active, q]);

  const setPicked = (next: Set<number>) => onChange({ mode: "pick", ids: [...next] });
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const toggleTeam = (ids: number[]) => {
    const next = new Set(picked);
    const all = ids.every((id) => next.has(id));
    ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
    setPicked(next);
  };
  const shownAllPicked = shown.length > 0 && shown.every((e) => picked.has(e.id));

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
        {(
          [
            { mode: "all", label: "All employees" },
            { mode: "pick", label: "Pick employees" },
          ] as const
        ).map((o) => (
          <button
            key={o.mode}
            type="button"
            onClick={() => onChange(o.mode === "all" ? { mode: "all" } : { mode: "pick", ids: [...picked] })}
            className={cn(
              "flex-1 py-1 px-3 rounded-md transition-all text-center",
              value.mode === o.mode ? "bg-white text-emerald-900 shadow-xs font-bold" : "text-slate-600 hover:text-slate-900"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>

      {value.mode === "all" ? (
        <p className="text-[11px] text-slate-500">Default target for everyone who has no target of their own.</p>
      ) : (
        <div className="rounded-lg border border-slate-200">
          <div className="flex items-center gap-2 border-b border-slate-100 p-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name, ID, team or role (TL, CO)"
                className="h-8 w-full rounded-md border border-slate-300 bg-white pl-7 pr-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-green-600"
              />
            </div>
            <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
              {picked.size} selected
            </span>
          </div>

          {teams.length > 0 && (
            <div className="flex flex-wrap gap-1 border-b border-slate-100 p-2">
              <Users className="mr-0.5 h-3.5 w-3.5 self-center text-slate-400" />
              {teams.map(([name, ids]) => {
                const all = ids.every((id) => picked.has(id));
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleTeam(ids)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                      all ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    )}
                    title={all ? "Unselect this team" : "Select the whole team"}
                  >
                    {name} ({ids.length})
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between px-2 pt-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const next = new Set(picked);
                shown.forEach((e) => (shownAllPicked ? next.delete(e.id) : next.add(e.id)));
                setPicked(next);
              }}
              className="font-semibold text-emerald-700 hover:underline disabled:opacity-40"
              disabled={shown.length === 0}
            >
              {shownAllPicked ? "Unselect" : "Select"} {q.trim() ? "these" : "all"} ({shown.length})
            </button>
            {picked.size > 0 && (
              <button type="button" onClick={() => setPicked(new Set())} className="font-semibold text-slate-500 hover:underline">
                Clear
              </button>
            )}
          </div>

          <ul className="max-h-52 overflow-y-auto p-1">
            {shown.length === 0 ? (
              <li className="px-2 py-4 text-center text-xs text-slate-400">No employee found.</li>
            ) : (
              shown.map((e) => {
                const on = picked.has(e.id);
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => toggle(e.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs",
                        on ? "bg-emerald-50" : "hover:bg-slate-50"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                          on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white"
                        )}
                      >
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{e.full_name}</span>
                      <span className={cn("shrink-0 rounded border px-1 py-px text-[10px] font-bold", roleOf(e).cls)}>
                        {roleOf(e).label}
                      </span>
                      <span className="shrink-0 text-[10.5px] text-slate-500">
                        {formatEmployeeId(e.id)}
                        {e.team_name ? ` · ${e.team_name}` : ""}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
