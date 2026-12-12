"use client";

import React, { useEffect, useMemo, useState } from "react";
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

/** Search box + select. `allowAll` adds an "All employees" option (value ""). */
export function TrackerEmployeeSelect({
  employees,
  value,
  onChange,
  allowAll = false,
}: {
  employees: TrackerEmployeeOption[];
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return employees;
    return employees.filter(
      (e) =>
        e.name.toLowerCase().includes(s) ||
        formatEmployeeId(e.id).toLowerCase().includes(s) ||
        String(e.id) === s
    );
  }, [employees, q]);

  const selected = employees.find((e) => String(e.id) === value);

  return (
    <div className="flex items-center gap-1.5">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search name / ID"
        className="h-9 w-36 rounded-md border border-slate-300 px-2 text-xs focus:outline-none focus:ring-2 focus:ring-green-600"
      />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-[200px] rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-green-600"
      >
        {allowAll && <option value="">All employees</option>}
        {!allowAll && !value && <option value="">Select employee…</option>}
        {selected && !filtered.includes(selected) && (
          <option value={String(selected.id)}>
            {selected.name} ({selected.role})
          </option>
        )}
        {filtered.map((e) => (
          <option key={e.id} value={String(e.id)}>
            {e.name} ({e.role}) — {formatEmployeeId(e.id)}
          </option>
        ))}
      </select>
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
