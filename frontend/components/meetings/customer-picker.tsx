"use client";

import { useEffect, useState } from "react";
import { Building, MapPin, RefreshCw, Search } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn, formatReadableDate } from "@/lib/utils";
import type { MeetingCustomer, MeetingCustomersResponse } from "@/types";
import { MEETING_SOURCES, OPEN_STAGES, STAGE_CHIP } from "./meeting-options";

/**
 * The executive's customers by category (FB, Fair, …) and stage (HP, P, FUP),
 * each with Indoor / Outdoor buttons to set up a meeting, or one `select` button
 * (Sales & Collection) instead.
 */
export function CustomerPicker({
  onboarded,
  employeeId,
  disabled,
  refreshKey,
  onPick,
  select,
}: {
  onboarded: boolean;
  employeeId?: number;
  disabled?: boolean;
  refreshKey: number;
  onPick?: (customer: MeetingCustomer, visitType: "indoor" | "client_site") => void;
  /** one button per customer instead of Indoor / Outdoor */
  select?: { label: string; onSelect: (customer: MeetingCustomer) => void };
}) {
  const [source, setSource] = useState("all");
  const [stage, setStage] = useState("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<MeetingCustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // search runs shortly after typing stops
  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.meetings
      .customers({ onboarded, source, status: onboarded ? undefined : stage, search: query, employeeId })
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Could not load customers."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [onboarded, source, stage, query, employeeId, refreshKey]);

  const counts = data?.counts ?? {};
  const total = Object.values(counts).reduce((t, c) => t + c.total, 0);
  const inSource = source === "all" ? null : counts[source];
  const stageCount = (k: "hp" | "p" | "fup") =>
    inSource ? inSource[k] : Object.values(counts).reduce((t, c) => t + c[k], 0);

  return (
    <div className="min-w-0 space-y-3">
      {/* Category */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
        {[{ key: "all", label: "All" }, ...MEETING_SOURCES].map((s) => {
          const n = s.key === "all" ? total : counts[s.key]?.total ?? 0;
          const on = source === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setSource(s.key)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer",
                on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-200 bg-white text-slate-700"
              )}
            >
              {s.label}
              <span className={cn("rounded-full px-1.5 text-[10px]", on ? "bg-white/20" : "bg-slate-100 text-slate-600")}>
                {n}
              </span>
            </button>
          );
        })}
      </div>

      {/* Stage + search */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {!onboarded && (
          <div className="grid grid-cols-4 gap-1.5 sm:flex">
            {[{ key: "all", label: "All", chip: "" }, ...OPEN_STAGES].map((st) => {
              const on = stage === st.key;
              const n = st.key === "all" ? (inSource ? inSource.total : total) : stageCount(st.key as "hp" | "p" | "fup");
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setStage(st.key)}
                  className={cn(
                    "min-w-0 truncate rounded-lg border px-1 py-1.5 text-xs font-extrabold transition-colors cursor-pointer sm:px-3",
                    on ? "border-slate-900 bg-slate-900 text-white" : st.chip || "border-slate-200 bg-white text-slate-700"
                  )}
                >
                  {st.label} <span className="font-semibold opacity-75">{n}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or phone"
            className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      {/* List */}
      {error ? (
        <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>
      ) : loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <RefreshCw className="h-4 w-4 animate-spin" /> Loading customers…
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          {source === "new_assignment"
            ? "New assignments will come here from the CRM."
            : onboarded
            ? "No onboarded customers here."
            : "No HP, P or FUP customers here."}
        </div>
      ) : (
        <ul className={cn("grid grid-cols-1 gap-2 md:grid-cols-2", loading && "opacity-60")}>
          {data?.items.map((c) => (
            <li key={c.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-bold text-slate-900">{c.name}</span>
                  {!onboarded && (
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-1.5 py-px text-[10px] font-extrabold uppercase",
                        STAGE_CHIP[c.status]
                      )}
                    >
                      {c.status}
                    </span>
                  )}
                </div>
                <div className="truncate text-[11px] text-slate-500">
                  {c.phone}
                  {c.last_meeting_date ? ` · last met ${formatReadableDate(c.last_meeting_date)}` : ""}
                </div>
              </div>
              {select ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => select.onSelect(c)}
                  className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-emerald-700 px-3.5 text-xs font-bold text-white active:scale-95 disabled:opacity-40 cursor-pointer"
                >
                  {select.label}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onPick?.(c, "indoor")}
                    className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white active:scale-95 disabled:opacity-40 cursor-pointer"
                  >
                    <Building className="h-3.5 w-3.5" />
                    Indoor
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onPick?.(c, "client_site")}
                    className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white active:scale-95 disabled:opacity-40 cursor-pointer"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Outdoor
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.items.length && (
        <p className="text-center text-[11px] text-slate-500">
          Showing {data.items.length} of {data.total}. Search to find others.
        </p>
      )}
    </div>
  );
}
