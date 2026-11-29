"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { ShieldCheck, Users, Unlock, Search, X, Check, ChevronsUpDown } from "lucide-react";
import { Card, CardContent, Button } from "@/components/ui";
import { User, Report } from "@/types";
import { api, ApiError } from "@/lib/api";
import { formatEmployeeId } from "@/lib/utils";

interface SupervisorBarProps {
  isAdmin: boolean;
  isSubAdmin: boolean;
  selectedEmployeeId?: number;
  onSelectEmployee: (empId: number) => void;
  reportDate: string;
  report: Report | null;
  onReportUnlocked?: (updated: Report) => void;
  currentPage: "calls" | "meetings" | "sales";
}

export function SupervisorBar({
  isAdmin,
  isSubAdmin,
  selectedEmployeeId,
  onSelectEmployee,
  reportDate,
  report,
  onReportUnlocked,
  currentPage,
}: SupervisorBarProps) {
  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);

  // Searchable Employee Combobox State
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const selectedEmp = useMemo(
    () => employees.find((e) => e.id === selectedEmployeeId),
    [employees, selectedEmployeeId]
  );

  const filteredEmployees = useMemo(() => {
    if (!searchQuery.trim()) return employees;
    const q = searchQuery.toLowerCase().trim();

    // Priority 1: Names or usernames starting with the search query (first letter / prefix)
    const startsWithName: User[] = [];
    // Priority 2: Other substring matches in name, username, or EMP ID
    const containsMatch: User[] = [];

    for (const emp of employees) {
      const name = (emp.full_name || "").toLowerCase();
      const username = (emp.username || "").toLowerCase();
      const idStr = formatEmployeeId(emp.id).toLowerCase();

      if (name.startsWith(q) || username.startsWith(q)) {
        startsWithName.push(emp);
      } else if (name.includes(q) || username.includes(q) || idStr.includes(q)) {
        containsMatch.push(emp);
      }
    }

    return [...startsWithName, ...containsMatch];
  }, [employees, searchQuery]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api.employees
      .list({ is_active: true })
      .then((data) => {
        if (!mounted) return;
        const staff = data.filter((e) => e.role === "employee" || e.role === "tl" || e.role === "co");
        const listToUse = staff.length > 0 ? staff : data;
        setEmployees(listToUse);

        // If no employee is currently selected, pick the first staff member automatically
        if (!selectedEmployeeId && listToUse.length > 0) {
          onSelectEmployee(listToUse[0].id);
        }
      })
      .catch((err) => {
        console.error("Failed to load staff list for supervisor bar", err);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [selectedEmployeeId, onSelectEmployee]);

  const handleReopen = async () => {
    if (!report) return;
    try {
      setReopening(true);
      setReopenError(null);
      const updated = await api.reports.reopen(report.id);
      if (onReportUnlocked) {
        onReportUnlocked(updated);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setReopenError(err.message);
      } else {
        setReopenError("Failed to unlock report.");
      }
    } finally {
      setReopening(false);
    }
  };

  return (
    <div className="mb-4">
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 sm:px-3.5 sm:py-2.5 shadow-sm text-white flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
        {/* Left / Top: Compact Badge, Title & Mobile Unlock */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <span className="text-xs font-bold text-white tracking-wide">
              Supervisor Mode
            </span>
            <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full border border-slate-700 font-medium">
              {isAdmin ? "Admin" : "Sub-Admin"}
            </span>
          </div>

          {/* Unlock Button on Mobile Header */}
          {report?.status === "submitted" && (
            <div className="md:hidden">
              <Button
                variant="outline"
                size="sm"
                onClick={handleReopen}
                loading={reopening}
                className="bg-amber-500/10 text-amber-300 border-amber-500/40 hover:bg-amber-500/20 text-xs font-semibold h-7 px-2 shadow-xs"
                title="Unlock report for edits"
              >
                <Unlock className="w-3 h-3 mr-1 text-amber-400" />
                Unlock
              </Button>
            </div>
          )}
        </div>

        {/* Right / Bottom: Employee Selector & Quick Links */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 w-full md:w-auto min-w-0">
          {/* Searchable Employee Selector Dropdown (Optimized for Mobile & Desktop) */}
          <div ref={dropdownRef} className="relative w-full sm:w-72 md:w-80 min-w-0">
            <button
              type="button"
              onClick={() => setIsOpen(!isOpen)}
              disabled={loading || employees.length === 0}
              className="flex items-center justify-between gap-2 bg-white rounded-lg px-2.5 py-1.5 shadow-2xs border border-slate-200 hover:border-slate-300 active:bg-slate-50 transition-colors w-full text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              title="Click or tap to search and choose employee"
            >
              <div className="flex items-center gap-2 min-w-0 truncate">
                <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                {selectedEmp ? (
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {selectedEmp.full_name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded shrink-0">
                      {formatEmployeeId(selectedEmp.id)}
                    </span>
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border shrink-0 ${
                        selectedEmp.role === "tl"
                          ? "bg-amber-50 text-amber-800 border-amber-200"
                          : selectedEmp.role === "co"
                          ? "bg-purple-50 text-purple-800 border-purple-200"
                          : "bg-blue-50 text-blue-800 border-blue-200"
                      }`}
                    >
                      {selectedEmp.role === "tl" ? "TL" : selectedEmp.role === "co" ? "CO" : "Exec"}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">
                    {loading ? "Loading staff..." : "Select employee..."}
                  </span>
                )}
              </div>
              <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>

            {/* Dropdown Popover */}
            {isOpen && (
              <div className="absolute left-0 right-0 sm:left-auto sm:right-0 sm:w-88 top-full mt-1.5 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-100 text-slate-900">
                {/* Search Box Header */}
                <div className="p-2 border-b border-slate-100 bg-slate-50/80">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Type name or first letter (e.g. Z, Zahir, EMP-01)..."
                      className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery("");
                          searchInputRef.current?.focus();
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Match Summary Bar */}
                <div className="px-3 py-1 bg-slate-100/70 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                  <span>
                    {searchQuery ? `Matching (${filteredEmployees.length})` : `All Staff (${employees.length})`}
                  </span>
                  {searchQuery && (
                    <span className="text-[9px] lowercase font-normal text-slate-400">
                      starts with &quot;{searchQuery}&quot; shown first
                    </span>
                  )}
                </div>

                {/* Employees Scrollable List */}
                <div className="max-h-60 sm:max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {filteredEmployees.length > 0 ? (
                    filteredEmployees.map((emp) => {
                      const isSelected = emp.id === selectedEmployeeId;
                      const roleTag = emp.role === "tl" ? "TL" : emp.role === "co" ? "CO" : "Exec";
                      return (
                        <button
                          key={emp.id}
                          type="button"
                          onClick={() => {
                            onSelectEmployee(emp.id);
                            setIsOpen(false);
                            setSearchQuery("");
                          }}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-emerald-50/80 text-emerald-950 font-bold"
                              : "hover:bg-slate-50 text-slate-800"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs truncate">{emp.full_name}</span>
                            <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded shrink-0">
                              {formatEmployeeId(emp.id)}
                            </span>
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border shrink-0 ${
                                emp.role === "tl"
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : emp.role === "co"
                                  ? "bg-purple-50 text-purple-800 border-purple-200"
                                  : "bg-blue-50 text-blue-800 border-blue-200"
                              }`}
                            >
                              {roleTag}
                            </span>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        </button>
                      );
                    })
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-400">
                      No employees found matching &quot;{searchQuery}&quot;
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Page Links: Calls, Meetings, Sales, Reports */}
          {selectedEmployeeId && (
            <div className="flex items-center gap-0.5 bg-slate-800/80 p-0.5 rounded-lg border border-slate-700 w-full sm:w-auto justify-between sm:justify-start">
              {currentPage !== "calls" && (
                <Link
                  href={`/calls?date=${reportDate}&employee_id=${selectedEmployeeId}`}
                  className="flex-1 sm:flex-initial text-center px-2 py-1 rounded text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                >
                  Calls
                </Link>
              )}
              {currentPage !== "meetings" && (
                <Link
                  href={`/meetings?date=${reportDate}&employee_id=${selectedEmployeeId}`}
                  className="flex-1 sm:flex-initial text-center px-2 py-1 rounded text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                >
                  Meetings
                </Link>
              )}
              {currentPage !== "sales" && (
                <Link
                  href={`/sales?date=${reportDate}&employee_id=${selectedEmployeeId}`}
                  className="flex-1 sm:flex-initial text-center px-2 py-1 rounded text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                >
                  Sales
                </Link>
              )}
              <Link
                href={`/reports?employee_id=${selectedEmployeeId}&start_date=${reportDate}&end_date=${reportDate}`}
                className="flex-1 sm:flex-initial text-center px-2 py-1 rounded text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:bg-slate-700 transition-colors"
              >
                Reports
              </Link>
            </div>
          )}

          {/* Unlock Button for Desktop View */}
          {report?.status === "submitted" && (
            <div className="hidden md:block">
              <Button
                variant="outline"
                size="sm"
                onClick={handleReopen}
                loading={reopening}
                className="bg-amber-500/10 text-amber-300 border-amber-500/40 hover:bg-amber-500/20 text-xs font-semibold h-7 px-2.5 shadow-xs shrink-0"
                title="Unlock report for edits"
              >
                <Unlock className="w-3 h-3 mr-1 text-amber-400" />
                Unlock
              </Button>
            </div>
          )}
        </div>
      </div>

      {reopenError && (
        <div className="mt-2 p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {reopenError}
        </div>
      )}
    </div>
  );
}
