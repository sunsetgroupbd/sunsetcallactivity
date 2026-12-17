import {
  Report,
  CallActivityEntry,
  MeetingActivityEntry,
  SalesCollectionEntry,
  ClientContactEntry,
  LEAD_CATEGORIES,
  MEETING_METRICS,
  OutdoorVisitLog,
} from "@/types";
import { formatEmployeeId } from "@/lib/utils";
import { PURPOSE_LABEL, SOURCE_LABEL, TYPE_META } from "@/components/meetings/meeting-options";

export interface FullReportExportData {
  report: Report;
  summary?: Record<string, unknown> | null;
  callEntries?: CallActivityEntry[];
  clientContacts?: ClientContactEntry[];
  meetingEntries?: MeetingActivityEntry[];
  salesEntries?: SalesCollectionEntry[];
  /** the day's meetings (outdoor_visit_logs); added as section 3.1 when given */
  dayMeetings?: OutdoorVisitLog[];
}

function escapeCsv(str: unknown): string {
  if (str === null || str === undefined) return '""';
  const s = String(str).replace(/"/g, '""');
  return `"${s}"`;
}

/**
 * Downloads a complete daily activity & financial report as a clean CSV file compatible with Excel/Google Sheets.
 */
export function exportFullReportToCSV(data: FullReportExportData) {
  const {
    report,
    summary,
    callEntries = [],
    clientContacts = [],
    meetingEntries = [],
    salesEntries = [],
    dayMeetings,
  } = data;

  const callsMap: Record<string, CallActivityEntry> = {};
  for (const entry of callEntries) {
    callsMap[entry.lead_category] = entry;
  }

  const meetingsMap: Record<string, MeetingActivityEntry> = {};
  for (const entry of meetingEntries) {
    meetingsMap[entry.metric_type] = entry;
  }

  const lines: string[] = [];

  // ── Document Header ──────────────────────────────────────────────────────────
  lines.push(`"SUNSET GROUP REAL ESTATE - DAILY ACTIVITY & PERFORMANCE REPORT"`);
  lines.push(`"Report ID",${escapeCsv(`REP-${report.id.toString().padStart(5, "0")}`)}`);
  const empIdFormatted = formatEmployeeId(report.employee_id);
  const officerName =
    report.employee_name && report.employee_name.trim() && report.employee_name.trim() !== "Employee"
      ? report.employee_name.trim()
      : `Staff Officer (${empIdFormatted})`;

  lines.push(`"Staff Officer",${escapeCsv(officerName)}`);
  lines.push(`"Employee ID",${escapeCsv(empIdFormatted)}`);
  lines.push(
    `"Submission Status",${escapeCsv(
      report.is_submitted ? "Finalized / Submitted" : "Draft (Unsubmitted)"
    )}`
  );
  lines.push(
    `"Submitted At",${escapeCsv(
      report.submitted_at
        ? new Date(report.submitted_at).toLocaleString()
        : "Pending Submission"
    )}`
  );
  lines.push("");

  // ── Executive KPI Summary ──────────────────────────────────────────────────
  if (summary) {
    lines.push(`"EXECUTIVE PERFORMANCE SUMMARY (KPIS)"`);
    lines.push(`"Total Calls Dialed",${escapeCsv(summary.total_dialed ?? 0)}`);
    lines.push(`"Total Calls Connected",${escapeCsv(summary.total_connected ?? 0)}`);
    lines.push(`"Connection Rate (%)",${escapeCsv(summary.connection_rate_pct ?? 0)}`);
    lines.push(`"Total Call Duration (Minutes)",${escapeCsv(summary.total_call_duration_minutes ?? 0)}`);
    lines.push(`"Total Meeting Duration (Minutes)",${escapeCsv(summary.total_meeting_duration_minutes ?? 0)}`);
    lines.push(`"Total Actual Cash Collection (BDT)",${escapeCsv(summary.total_actual_collection ?? 0)}`);
    lines.push(
      `"Total Commitments (BDT)",${escapeCsv(
        Number(summary.total_sales_commitments ?? 0) +
          Number(summary.total_tb_commitments ?? 0)
      )}`
    );
    lines.push("");
  }

  // ── Section 1: Call Activity & Lead Qualification ───────────────────────────
  lines.push(`"1. DAILY CALL ACTIVITY & LEAD QUALIFICATION"`);
  lines.push(
    [
      "Lead Category",
      "Till Today (Starting)",
      "10 AM – 2 PM",
      "2 PM – 5 PM",
      "5 PM onward",
      "HP (High Potential)",
      "P (Potential)",
      "FUP (Follow Up)",
      "NI (Not Interested)",
      "Total Dialed",
      "Total Connected",
    ]
      .map(escapeCsv)
      .join(",")
  );

  for (const cat of LEAD_CATEGORIES) {
    const row = callsMap[cat.key];
    const s1 = row?.slot_10_to_1 ?? 0;
    const s2 = row?.slot_2_to_5 ?? 0;
    const s3 = row?.slot_5_to_6 ?? 0;
    const hp = row?.hp_count ?? 0;
    const p = row?.p_count ?? 0;
    const fub = row?.fub_count ?? 0;
    const ni = row?.ni_count ?? 0;
    const rawDialed = (row?.total_dialed ?? 0) || s1 + s2 + s3;
    const connected = (row?.total_connected ?? 0) || hp + p + fub + ni;
    const dialed = Math.max(rawDialed, connected);

    lines.push(
      [
        cat.label,
        row?.till_today_status ?? 0,
        s1,
        s2,
        s3,
        hp,
        p,
        fub,
        ni,
        dialed,
        connected,
      ]
        .map(escapeCsv)
        .join(",")
    );
  }
  lines.push("");

  // ── Section 2: Priority Client Directory ───────────────────────────────────
  lines.push(`"2. PRIORITY CLIENT FOLLOW-UP DIRECTORY (HP / FUP / P)"`);
  lines.push(
    [
      "#",
      "Customer / Client Name",
      "Phone Number",
      "Lead Status",
      "Next Follow-Up Date",
      "Discussion Summary & Requirements",
    ]
      .map(escapeCsv)
      .join(",")
  );

  if (clientContacts.length === 0) {
    lines.push(`"No client follow-up contacts recorded for this date."`);
  } else {
    clientContacts.forEach((c, idx) => {
      lines.push(
        [
          idx + 1,
          c.client_name,
          c.phone_number || "",
          c.category,
          c.follow_up_date || "",
          c.discussion_notes || "",
        ]
          .map(escapeCsv)
          .join(",")
      );
    });
  }
  lines.push("");

  // ── Section 3: Meeting Time Daily Breakdown ────────────────────────────────
  lines.push(`"3. MEETING TIME DAILY BREAKDOWN"`);
  lines.push(
    [
      "Activity Metric",
      "Unit",
      "Till Today",
      "10 AM – 2 PM",
      "2 PM – 5 PM",
      "5 PM onward",
      "Daily Total",
    ]
      .map(escapeCsv)
      .join(",")
  );

  for (const m of MEETING_METRICS) {
    const row = meetingsMap[m.key];
    const s1 = row?.slot_10_to_1 ?? 0;
    const s2 = row?.slot_2_to_5 ?? 0;
    const s3 = row?.slot_5_to_6 ?? 0;
    const tot = s1 + s2 + s3;

    lines.push(
      [m.label, m.unit, row?.till_today ?? 0, s1, s2, s3, tot]
        .map(escapeCsv)
        .join(",")
    );
  }
  lines.push("");

  // ── Section 3.1: Meetings of the day ───────────────────────────────────────
  if (dayMeetings) {
    lines.push(`"3.1 MEETINGS OF THE DAY"`);
    lines.push(
      ["Start", "End", "Minutes", "Type", "Customer", "Phone", "Category", "Purpose", "Clients", "Guests", "Status", "Cancel reason"]
        .map(escapeCsv)
        .join(",")
    );
    if (dayMeetings.length === 0) lines.push(`"No meetings recorded for this date."`);
    for (const m of dayMeetings) {
      const indoor = m.visit_type === "indoor";
      lines.push(
        [
          m.departure_time ?? "",
          m.return_time ?? "",
          m.duration_minutes ?? 0,
          TYPE_META[m.visit_type]?.label ?? m.visit_type,
          m.lead_name ?? m.title ?? "",
          m.lead_phone ?? "",
          m.lead_source ? SOURCE_LABEL[m.lead_source] ?? m.lead_source : "",
          m.purpose ? PURPOSE_LABEL[m.purpose] : "",
          indoor ? (m.client_count ?? 0) + (m.extra_client_count ?? 0) : "",
          indoor ? (m.guest_count ?? 0) + (m.extra_guest_count ?? 0) : "",
          m.status === "cancelled" ? "Cancelled" : m.status === "in_progress" ? "No end time" : "Done",
          m.cancel_reason ?? "",
        ]
          .map(escapeCsv)
          .join(",")
      );
    }
    lines.push("");
  }

  // ── Section 4: Sales & Collections ─────────────────────────────────────────
  lines.push(`"4. SALES & COLLECTION TRANSACTIONS"`);
  lines.push(
    [
      "#",
      "Customer Name",
      "Customer Phone",
      "Reference / Project",
      "Category",
      "Amount (BDT)",
      "Payment Method",
      "Promised Payment Date",
      "Reschedule Count",
    ]
      .map(escapeCsv)
      .join(",")
  );

  if (salesEntries.length === 0) {
    lines.push(`"No sales or collection entries recorded for this date."`);
  } else {
    salesEntries.forEach((s, idx) => {
      lines.push(
        [
          idx + 1,
          s.customer_name || "",
          s.customer_phone || "",
          s.reference || "",
          s.category.replace(/_/g, " ").toUpperCase(),
          s.amount,
          s.payment_method || "",
          s.expected_payment_date || "",
          s.reschedule_count ?? 0,
        ]
          .map(escapeCsv)
          .join(",")
      );
    });
  }

  // Prepend UTF-8 BOM (\uFEFF) so Excel opens UTF-8 correctly without garbled text or truncation
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safeEmp = (
    report.employee_name || `emp_${report.employee_id}`
  ).replace(/[^a-zA-Z0-9_-]/g, "_");
  link.setAttribute("href", url);
  link.setAttribute(
    "download",
    `sunset_report_${report.report_date}_${safeEmp}.csv`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
