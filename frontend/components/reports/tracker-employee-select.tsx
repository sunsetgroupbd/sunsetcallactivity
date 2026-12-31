"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Search, Users, X } from "lucide-react";
import { api } from "@/lib/api";
import { formatEmployeeId } from "@/lib/utils";

export interface TrackerEmployeeOption {
  id: number;
  name: string;
  role: string;
}

/** Active sales staff (Exec / TL / CO), sorted by name. */
export function useTrackerEmployees(): TrackerEmployeeOption[] {
  const [list, setList] = useState<TrackerEmployeeOption[]>([]);
  useEffect(() => {
    api.employees
      .list({ is_active: true, limit: 500 })
      .then((data) => {
        const staff = data.filter((e) => e.role === "employee" || e.role === "tl" || e.role === "co");
        setList(
          staff
            .map((e) => ({
              id: e.id,
              name: e.full_name || e.username,
              role: e.role === "tl" ? "TL" : e.role === "co" ? "CO" : "Exec",
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      })
      .catch(() => setList([]));
  }, []);
  return list;
}

const ROLE_STYLE: Record<string, string> = {
  TL: "bg-amber-50 text-amber-800 border-amber-200",
  CO: "bg-purple-50 text-purple-800 border-purple-200",
  Exec: "bg-blue-50 text-blue-800 border-blue-200",
};

function RoleTag({ role }: { role: string }) {
  return (
    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 ${ROLE_STYLE[role] ?? ROLE_STYLE.Exec}`}>
      {role}
    </span>
  );
}

/**
 * Searchable employee combobox — same look & behaviour as the Dashboard filter
 * (full width on mobile, prefix matches first). `allowAll` adds "All Employees" (value "").
 */
export function TrackerEmployeeSelect({
  employees,
  value,
  onChange,
  allowAll = false,
  fullWidth = false,
}: {
  employees: TrackerEmployeeOption[];
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
  /** fill the parent on every screen (e.g. inside a filter grid cell) */
  fullWidth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    const t = setTimeout(() => searchRef.current?.focus(), 50);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return employees;
    const starts: TrackerEmployeeOption[] = [];
    const contains: TrackerEmployeeOption[] = [];
    for (const e of employees) {
      const name = e.name.toLowerCase();
      if (name.startsWith(s)) starts.push(e);
      else if (name.includes(s) || formatEmployeeId(e.id).toLowerCase().includes(s)) contains.push(e);
    }
    return [...starts, ...contains];
  }, [employees, q]);

  const selected = employees.find((e) => String(e.id) === value);
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQ("");
  };
  const showAll = allowAll && (!q || "all employees".includes(q.toLowerCase()));

  return (
    <div ref={rootRef} className={fullWidth ? "relative w-full z-30" : "relative w-full sm:w-72 z-30"}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full h-9 border border-slate-300 rounded-lg px-2.5 text-xs font-semibold text-slate-800 bg-white hover:border-slate-400 active:bg-slate-50 transition-colors flex items-center justify-between gap-2 shadow-2xs focus:outline-none focus:ring-2 focus:ring-green-600/30 focus:border-green-600 cursor-pointer"
        title="Click or tap to search and choose employee"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Users className="w-3.5 h-3.5 text-green-700 shrink-0" />
          {selected ? (
            <>
              <span className="font-bold text-slate-900 truncate">{selected.name}</span>
              <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 rounded shrink-0">
                {formatEmployeeId(selected.id)}
              </span>
              <RoleTag role={selected.role} />
            </>
          ) : (
            <span className="font-bold text-slate-800 truncate">
              {allowAll ? `All Employees (${employees.length})` : "Select employee…"}
            </span>
          )}
        </div>
        <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 sm:left-auto sm:right-0 sm:w-88 top-full mt-1.5 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden text-slate-900">
          <div className="p-2 border-b border-slate-100 bg-slate-50/80">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Type name or first letter..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-green-600 font-medium"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    searchRef.current?.focus();
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded"
                  aria-label="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="px-3 py-1 bg-slate-100/70 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            {q ? `Matching (${filtered.length})` : `All Staff (${employees.length})`}
          </div>

          <div className="max-h-60 sm:max-h-72 overflow-y-auto divide-y divide-slate-100">
            {showAll && (
              <button
                type="button"
                onClick={() => pick("")}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer ${
                  value === "" ? "bg-green-50/80 text-green-950 font-bold" : "hover:bg-slate-50 text-slate-800"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-green-700" />
                  <span className="text-xs font-bold">All Employees</span>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 rounded font-mono">{employees.length} staff</span>
                </div>
                {value === "" && <Check className="w-3.5 h-3.5 text-green-700 shrink-0" />}
              </button>
            )}
            {filtered.length > 0 ? (
              filtered.map((e) => {
                const isSel = String(e.id) === value;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => pick(String(e.id))}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer ${
                      isSel ? "bg-green-50/80 text-green-950 font-bold" : "hover:bg-slate-50 text-slate-800"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs truncate">{e.name}</span>
                      <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 rounded shrink-0">
                        {formatEmployeeId(e.id)}
                      </span>
                      <RoleTag role={e.role} />
                    </div>
                    {isSel && <Check className="w-3.5 h-3.5 text-green-700 shrink-0" />}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-6 text-center text-xs text-slate-400">No employee matches &quot;{q}&quot;</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Current month in Dhaka as YYYY-MM. */
export function currentDhakaMonth(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${y}-${m}`;
}
