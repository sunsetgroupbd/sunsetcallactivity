"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Phone,
  PhoneCall,
  Search,
  Plus,
  RefreshCw,
  Clock,
  Calendar,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Flame,
  Star,
  Users,
  Building,
  UserCheck,
  Tag,
  ArrowRight,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  ShieldAlert,
  Loader2,
  Globe,
  Building2,
  Snowflake,
  Handshake,
  User as UserIcon,
  Trash2,
  History,
  AlertCircle,
  X,
  Share2,
  UserPlus,
  Undo2,
  ArrowRightLeft,
  Send,
  Rocket,
  Tent,
  Inbox,
  Recycle,
  MapPin,
  Layers,
} from "lucide-react";
import {
  WorkflowLead,
  WorkflowLeadSource,
  WorkflowLeadStatus,
  LeadCallLog,
  LeadSummaryResponse,
  LeadStatusCounts,
  CreateLeadPayload,
  User as UserType,
  LeadTransferPreview,
  LeadTransferPayload,
  LeadTransferResponse,
  LeadTransferLog,
} from "@/types";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { FairLeadsSheet } from "@/components/leads/fair-leads-sheet";
import { ExchangeChips } from "@/components/leads/exchange-chips";
import { formatReadableDate, cn, formatEmployeeId } from "@/lib/utils";

interface LeadDialingDashboardProps {
  selectedEmployeeId?: number;
  onCallLogged?: () => void;
}

const SOURCES: {
  key: WorkflowLeadSource;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeBg: string;
  badgeActiveBg: string;
  iconColor: string;
}[] = [
  {
    key: "new_assignment",
    label: "New Assignment",
    icon: Inbox,
    activeBg: "bg-rose-600 border-rose-600 text-white",
    badgeActiveBg: "bg-rose-700 text-white border-rose-500",
    iconColor: "text-rose-600",
  },
  {
    key: "fb_lead",
    label: "FB Lead",
    icon: Globe,
    activeBg: "bg-blue-600 border-blue-600 text-white",
    badgeActiveBg: "bg-blue-700 text-white border-blue-500",
    iconColor: "text-blue-600",
  },
  {
    key: "fair_lead",
    label: "Fair Lead",
    icon: Building2,
    activeBg: "bg-purple-700 border-purple-700 text-white",
    badgeActiveBg: "bg-purple-800 text-white border-purple-600",
    iconColor: "text-purple-700",
  },
  {
    key: "cold_lead",
    label: "Cold Lead",
    icon: Snowflake,
    activeBg: "bg-sky-700 border-sky-700 text-white",
    badgeActiveBg: "bg-sky-800 text-white border-sky-600",
    iconColor: "text-sky-700",
  },
  {
    key: "reference",
    label: "Reference",
    icon: Handshake,
    activeBg: "bg-amber-600 border-amber-600 text-white",
    badgeActiveBg: "bg-amber-700 text-white border-amber-500",
    iconColor: "text-amber-600",
  },
  {
    key: "personal",
    label: "Personal",
    icon: UserIcon,
    activeBg: "bg-emerald-600 border-emerald-600 text-white",
    badgeActiveBg: "bg-emerald-700 text-white border-emerald-500",
    iconColor: "text-emerald-600",
  },
  {
    // Junk leads given out (to new joiners or by an admin); kept out of the other boxes
    key: "reassigned",
    label: "Reassigned Lead",
    icon: Recycle,
    activeBg: "bg-slate-700 border-slate-700 text-white",
    badgeActiveBg: "bg-slate-800 text-white border-slate-600",
    iconColor: "text-slate-700",
  },
];

/** "all" = the All Leads box: every lead of the executive together */
type SourceKey = WorkflowLeadSource | "all";
const ALL_SOURCE = {
  key: "all" as const,
  label: "All Leads",
  icon: Layers,
  activeBg: "bg-slate-900 border-slate-900 text-white",
  badgeActiveBg: "bg-slate-700 text-white border-slate-600",
  iconColor: "text-slate-800",
};
const sourceLabel = (lead: { source: string; junk_given_at?: string | null }) =>
  lead.junk_given_at ? "Reassigned Lead" : SOURCES.find((x) => x.key === lead.source)?.label ?? lead.source;

/** New leads can't be added to these boxes (they are filled by the server) */
const SERVER_ONLY_SOURCES: WorkflowLeadSource[] = ["new_assignment", "reassigned"];
const addableSource = (s: SourceKey): WorkflowLeadSource =>
  s === "all" || SERVER_ONLY_SOURCES.includes(s) ? "fb_lead" : s;

const STATUSES: { key: WorkflowLeadStatus; label: string; fullLabel: string; badgeClass: string; chipBg: string }[] = [
  {
    key: "hp",
    label: "HP",
    fullLabel: "High Potential",
    badgeClass: "bg-emerald-500/15 text-emerald-700 border-emerald-300",
    chipBg: "border-emerald-500 bg-emerald-50 text-emerald-900",
  },
  {
    key: "p",
    label: "P",
    fullLabel: "Potential",
    badgeClass: "bg-blue-500/15 text-blue-700 border-blue-300",
    chipBg: "border-blue-500 bg-blue-50 text-blue-900",
  },
  {
    key: "fup",
    label: "FUP",
    fullLabel: "Follow Up",
    badgeClass: "bg-amber-500/15 text-amber-700 border-amber-300",
    chipBg: "border-amber-500 bg-amber-50 text-amber-900",
  },
];

// New Assignment leads start here; a call moves them to HP / P / FUP / NI (NR keeps them New)
const NEW_STATUS = {
  key: "new" as WorkflowLeadStatus,
  label: "NEW",
  fullLabel: "New",
  badgeClass: "bg-rose-500/15 text-rose-700 border-rose-300",
  chipBg: "border-rose-500 bg-rose-50 text-rose-900",
};
const BADGE_STATUSES = [NEW_STATUS, ...STATUSES];

/** The call result to pre-select: a New lead has no result yet */
const outcomeFor = (status?: WorkflowLeadStatus | null): WorkflowLeadStatus =>
  !status || status === "new" ? "fup" : status;

const ALL_OUTCOME_STATUSES: {
  key: WorkflowLeadStatus;
  label: string;
  badge: string;
  desc: string;
  color: string;
}[] = [
  {
    key: "hp",
    label: "HP (High Potential)",
    badge: "HP",
    desc: "Very interested client, ready for meeting or site visit",
    color: "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600",
  },
  {
    key: "p",
    label: "P (Potential)",
    badge: "P",
    desc: "Interested client, needs ongoing nurture & info",
    color: "bg-blue-600 hover:bg-blue-700 text-white border-blue-600",
  },
  {
    key: "fup",
    label: "FUP (Follow Up)",
    badge: "FUP",
    desc: "Call back later, schedule another call session",
    color: "bg-amber-600 hover:bg-amber-700 text-white border-amber-600",
  },
  {
    key: "ni",
    label: "NI (Not Interested)",
    badge: "NI",
    desc: "Client explicitly declined or rejected",
    color: "bg-rose-600 hover:bg-rose-700 text-white border-rose-600",
  },
  {
    key: "nr",
    label: "NR (Not Reached)",
    badge: "NR",
    desc: "Unanswered, busy, or switched off (remains in pool)",
    color: "bg-slate-600 hover:bg-slate-700 text-white border-slate-600",
  },
];

export function LeadDialingDashboard({
  selectedEmployeeId,
  onCallLogged,
}: LeadDialingDashboardProps) {
  const { user, isAdmin, isSubAdmin, canDelete } = useAuth();
  const isSupervisor = isAdmin || isSubAdmin;

  // Selected Category & Sub-status filter
  const [selectedSource, setSelectedSource] = useState<SourceKey>("fb_lead");
  const [selectedStatus, setSelectedStatus] = useState<WorkflowLeadStatus | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Data states
  const [summary, setSummary] = useState<LeadSummaryResponse | null>(null);
  const [leads, setLeads] = useState<WorkflowLead[]>([]);
  const [totalLeads, setTotalLeads] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Calling & Modal states
  const [activeCallLead, setActiveCallLead] = useState<WorkflowLead | null>(null);
  const [callOutcomeModalOpen, setCallOutcomeModalOpen] = useState(false);
  const [selectedOutcomeStatus, setSelectedOutcomeStatus] = useState<WorkflowLeadStatus>("fup");
  const [callNotes, setCallNotes] = useState("");
  const [callDurationSeconds, setCallDurationSeconds] = useState<number | undefined>(undefined);
  const [submittingOutcome, setSubmittingOutcome] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // New Lead Modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [fairSheetOpen, setFairSheetOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateLeadPayload>({
    name: "",
    phone: "",
    source: "fb_lead",
    status: "fup",
    assigned_to_id: selectedEmployeeId || user?.id,
    notes: "",
  });
  const [creatingLead, setCreatingLead] = useState(false);
  const [executivesList, setExecutivesList] = useState<UserType[]>([]);
  const [colleaguesList, setColleaguesList] = useState<UserType[]>([]);
  const [loadingColleagues, setLoadingColleagues] = useState(false);

  // Delete Lead state (Admin / Sub-Admin only)
  const [leadToDelete, setLeadToDelete] = useState<WorkflowLead | null>(null);
  const [deletingLead, setDeletingLead] = useState(false);

  // Remarks & Call History Modal state
  const [historyModalLead, setHistoryModalLead] = useState<WorkflowLead | null>(null);
  const [historyLogs, setHistoryLogs] = useState<LeadCallLog[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Temporary Absence Coverage / Delegation states
  const [delegationFilter, setDelegationFilter] = useState<"all" | "owned_only" | "delegated_to_me">("all");
  const [leadToDelegate, setLeadToDelegate] = useState<WorkflowLead | null>(null);
  const [delegateTargetEmpId, setDelegateTargetEmpId] = useState<number | undefined>(undefined);
  const [delegateNotes, setDelegateNotes] = useState("");
  const [delegatingLead, setDelegatingLead] = useState(false);
  const [bulkDelegateModalOpen, setBulkDelegateModalOpen] = useState(false);
  const [bulkDelegating, setBulkDelegating] = useState(false);
  const [bulkRevoking, setBulkRevoking] = useState(false);
  const [dialedLeadIds, setDialedLeadIds] = useState<Set<number>>(new Set());

  // Lead Transfer & Handover states (Strictly Admin & Sub-Admin Only)
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferFromEmpId, setTransferFromEmpId] = useState<number | undefined>(undefined);
  const [transferToEmpId, setTransferToEmpId] = useState<number | undefined>(undefined);
  const [transferScope, setTransferScope] = useState<"all" | "active_pipeline" | "selected" | "fair_lead" | "fb_lead">("all");
  const [transferReason, setTransferReason] = useState<string>("Employee resignation / Switched job");
  const [transferPreview, setTransferPreview] = useState<LeadTransferPreview | null>(null);
  const [loadingTransferPreview, setLoadingTransferPreview] = useState(false);
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<number>>(new Set());
  const [transferHistoryModalOpen, setTransferHistoryModalOpen] = useState(false);
  const [transferHistoryLogs, setTransferHistoryLogs] = useState<LeadTransferLog[]>([]);
  const [loadingTransferHistory, setLoadingTransferHistory] = useState(false);

  // Lead Onboarding states
  const [onboardModalOpen, setOnboardModalOpen] = useState(false);
  const [leadToOnboard, setLeadToOnboard] = useState<WorkflowLead | null>(null);
  const [onboardingLead, setOnboardingLead] = useState(false);
  const [onboardMessage, setOnboardMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleOpenOnboardModal = (lead: WorkflowLead) => {
    setLeadToOnboard(lead);
    setOnboardMessage(null);
    setOnboardModalOpen(true);
  };

  const handleConfirmOnboard = async () => {
    if (!leadToOnboard) return;
    setOnboardingLead(true);
    setOnboardMessage(null);
    try {
      const res = await api.leadWorkflow.onboardLead(leadToOnboard.id);
      // Immediately mark as onboarded in state
      setLeads((prev) =>
        prev.map((l) =>
          l.id === leadToOnboard.id
            ? {
                ...l,
                is_onboarded: true,
                onboarded_at: res.lead.onboarded_at,
                onboarded_by_name: res.lead.onboarded_by_name,
                onboard_response: res.lead.onboard_response,
              }
            : l
        )
      );
      setOnboardMessage({
        type: "success",
        text: res.message || "Lead onboarded successfully and permanently locked!",
      });
      setTimeout(() => {
        setOnboardModalOpen(false);
        setLeadToOnboard(null);
        setOnboardMessage(null);
      }, 1400);
      if (onCallLogged) onCallLogged();
    } catch (err: any) {
      setOnboardMessage({
        type: "error",
        text: err?.message || "Failed to onboard lead. Please try again.",
      });
    } finally {
      setOnboardingLead(false);
    }
  };

  // Track pending native phone call
  const pendingCallRef = useRef<{
    lead: WorkflowLead;
    startedAt: number;
    channel: "phone" | "whatsapp";
  } | null>(null);
  // Channel of the call whose outcome modal is open (WhatsApp calls count as WP Calls)
  const activeCallChannelRef = useRef<"phone" | "whatsapp">("phone");

  // Jump to New Assignment once if there are uncalled CRM leads
  const openedNewRef = useRef(false);
  // Lead list panel: a source box click scrolls here (PC and mobile)
  const listPanelRef = useRef<HTMLDivElement>(null);
  const [checkingCrm, setCheckingCrm] = useState(false);

  // ─── 1. Fetch Summary Counts ───────────────────────────────────────────────
  const fetchSummary = useCallback(async () => {
    try {
      const data = await api.leadWorkflow.getSummary(selectedEmployeeId);
      setSummary(data);
      if (!openedNewRef.current && (data.new_assignment?.new || 0) > 0) {
        openedNewRef.current = true;
        setSelectedSource("new_assignment");
        setSelectedStatus("all");
      }
    } catch (err: any) {
      console.error("Failed to load lead summary:", err);
    }
  }, [selectedEmployeeId]);

  // ─── 2. Fetch Leads List ───────────────────────────────────────────────────
  const fetchLeads = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.leadWorkflow.getLeads({
        source: selectedSource,
        status: selectedStatus === "all" ? undefined : selectedStatus,
        search: searchQuery.trim() || undefined,
        employee_id: selectedEmployeeId,
        delegation: delegationFilter === "all" ? undefined : delegationFilter,
        limit: 150,
      });
      setLeads(res.items);
      setTotalLeads(res.total);
    } catch (err: any) {
      console.error("Failed to load leads:", err);
      setError(err?.message || "Failed to load leads list.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedSource, selectedStatus, searchQuery, selectedEmployeeId, delegationFilter]);

  // Load on mount and when filters change
  useEffect(() => {
    fetchSummary();
    fetchLeads();
  }, [fetchSummary, fetchLeads]);

  // Fetch shareable colleagues for lead sharing (strictly own team members for employees)
  const fetchShareableColleagues = useCallback(async (leadId?: number) => {
    try {
      setLoadingColleagues(true);
      const list = await api.leadWorkflow.getShareableColleagues(leadId);
      const safeList = Array.isArray(list) ? list : [];
      setColleaguesList(safeList);
      return safeList;
    } catch (err: any) {
      console.warn("Could not fetch shareable colleagues:", err);
      return [];
    } finally {
      setLoadingColleagues(false);
    }
  }, []);

  useEffect(() => {
    fetchShareableColleagues();
  }, [fetchShareableColleagues]);

  // Load employee list for admin assignment dropdown (only if admin/subadmin)
  useEffect(() => {
    if (isAdmin) {
      api.employees
        .list({ limit: 200, is_active: true })
        .then((res) => {
          setExecutivesList(Array.isArray(res) ? res : []);
        })
        .catch((err) => console.warn("Could not fetch executives list:", err));
    }
  }, [isAdmin]);

  // "Check new leads": ask the server to pull from the CRM now, then reload
  const handleCheckNewLeads = async () => {
    setCheckingCrm(true);
    const before = summary?.new_assignment?.new || 0;
    let msg: string;
    try {
      const res = await api.crmAssignments.refresh();
      const data = await api.leadWorkflow.getSummary(selectedEmployeeId);
      setSummary(data);
      const added = (data.new_assignment?.new || 0) - before;
      msg = !res.ok
        ? res.error || "Could not reach the CRM right now."
        : added > 0
          ? `✓ ${added} new lead${added > 1 ? "s" : ""} from the CRM`
          : "No new leads right now";
    } catch {
      msg = "Could not check the CRM. Try again.";
    }
    await fetchLeads();
    setCheckingCrm(false);
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(null), 3500);
  };

  // ─── 3. Android Call Detection Event Listeners ─────────────────────────────
  useEffect(() => {
    const handleVisibilityChange = () => {
      // When executive returns to the app from the phone's native dialer
      if (document.visibilityState === "visible" && pendingCallRef.current) {
        const pending = pendingCallRef.current;
        const elapsed = Math.round((Date.now() - pending.startedAt) / 1000);
        pendingCallRef.current = null;

        // Open After-Call Status Modal automatically
        activeCallChannelRef.current = pending.channel;
        setActiveCallLead(pending.lead);
        setSelectedOutcomeStatus(outcomeFor(pending.lead.status));
        setCallDurationSeconds(elapsed > 0 ? elapsed : undefined);
        setCallNotes("");
        setCallOutcomeModalOpen(true);
      }
    };

    const handleWindowFocus = () => {
      if (pendingCallRef.current) {
        handleVisibilityChange();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWindowFocus);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, []);

  // ─── 4. Initiate Call via Native Dialer ────────────────────────────────────
  const handleDial = (lead: WorkflowLead) => {
    // Clean phone number: remove spaces and dashes
    const cleanPhone = lead.phone.replace(/[^0-9+]/g, "");

    // Immediately mark as dialed in local state so UI updates instantly
    setDialedLeadIds((prev) => new Set(prev).add(lead.id));

    // Record pending call context for visibility return trigger
    pendingCallRef.current = {
      lead,
      startedAt: Date.now(),
      channel: "phone",
    };

    // Open phone's native dialer
    window.location.href = `tel:${cleanPhone}`;
  };

  // Format phone number for WhatsApp (BD local 01XXXXXXXXX -> 8801XXXXXXXXX)
  const formatWhatsAppNumber = (phone: string): string => {
    const digits = phone.replace(/[^0-9]/g, "");
    if (!digits) return "";
    if (digits.startsWith("01") && digits.length === 11) {
      return `88${digits}`;
    }
    return digits;
  };

  // Initiate Call / Chat via WhatsApp (also counts as dial & triggers outcome popup on return)
  const handleWhatsAppDial = (lead: WorkflowLead) => {
    const waNumber = formatWhatsAppNumber(lead.phone);
    if (!waNumber) return;

    setDialedLeadIds((prev) => new Set(prev).add(lead.id));
    pendingCallRef.current = {
      lead,
      startedAt: Date.now(),
      channel: "whatsapp",
    };

    window.open(`https://wa.me/${waNumber}`, "_blank", "noopener,noreferrer");
  };

  // Remarks & Activity History viewer
  const handleOpenHistory = async (lead: WorkflowLead) => {
    setHistoryModalLead(lead);
    setHistoryLogs(lead.call_logs || []);
    try {
      setHistoryLoading(true);
      const logs = await api.leadWorkflow.getCallLogs(lead.id);
      setHistoryLogs(logs);
    } catch (err: any) {
      console.error("Failed to load call logs:", err);
    } finally {
      setHistoryLoading(false);
    }
  };

  // Manual Trigger in case auto-return is missed
  const handleOpenOutcomeManually = (lead: WorkflowLead) => {
    activeCallChannelRef.current = "phone";
    setActiveCallLead(lead);
    setSelectedOutcomeStatus(outcomeFor(lead.status));
    setCallDurationSeconds(undefined);
    setCallNotes("");
    setCallOutcomeModalOpen(true);
  };

  // ─── 5. Submit Call Outcome & Move Status ──────────────────────────────────
  const handleConfirmOutcome = async () => {
    if (!activeCallLead) return;

    // Call Remarks / Customer Feedback is mandatory for all statuses except NR
    if (selectedOutcomeStatus !== "nr" && !callNotes.trim()) {
      alert("Call Remarks / Customer Feedback is required for this status.");
      return;
    }

    try {
      setSubmittingOutcome(true);
      const updatedLead = await api.leadWorkflow.recordCallOutcome(activeCallLead.id, {
        new_status: selectedOutcomeStatus,
        call_duration_seconds: callDurationSeconds,
        notes: callNotes.trim() || undefined,
        channel: activeCallChannelRef.current,
      });

      // Show success toast
      const statusLabel =
        ALL_OUTCOME_STATUSES.find((s) => s.key === selectedOutcomeStatus)?.badge ||
        selectedOutcomeStatus.toUpperCase();
      setSuccessToast(
        `✓ Call saved! Lead moved to ${statusLabel} & daily call report updated.`
      );
      setTimeout(() => setSuccessToast(null), 4500);

      // Close modal
      setCallOutcomeModalOpen(false);
      setActiveCallLead(null);

      // Refresh list & summary counts
      await Promise.all([fetchSummary(), fetchLeads()]);

      // Notify parent to refresh daily sheet
      if (onCallLogged) {
        onCallLogged();
      }
    } catch (err: any) {
      alert(`Error saving call outcome: ${err?.message || "Unknown error"}`);
    } finally {
      setSubmittingOutcome(false);
    }
  };

  // ─── 6. Create New Lead ────────────────────────────────────────────────────
  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.name.trim() || !createForm.phone.trim()) {
      alert("Please provide both customer name and phone number.");
      return;
    }

    try {
      setCreatingLead(true);
      await api.leadWorkflow.createLead({
        ...createForm,
        assigned_to_id: isSupervisor
          ? createForm.assigned_to_id || selectedEmployeeId || user?.id
          : user?.id,
      });

      setCreateModalOpen(false);
      setCreateForm({
        name: "",
        phone: "",
        source: addableSource(selectedSource),
        status: "fup",
        assigned_to_id: selectedEmployeeId || user?.id,
        notes: "",
      });

      setSuccessToast("✓ Lead created successfully!");
      setTimeout(() => setSuccessToast(null), 3500);

      await Promise.all([fetchSummary(), fetchLeads()]);
    } catch (err: any) {
      alert(`Failed to create lead: ${err?.message || "Unknown error"}`);
    } finally {
      setCreatingLead(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!leadToDelete) return;
    try {
      setDeletingLead(true);
      await api.leadWorkflow.deleteLead(leadToDelete.id);
      setSuccessToast(`✓ Lead "${leadToDelete.name}" deleted successfully.`);
      setTimeout(() => setSuccessToast(null), 3500);
      setLeadToDelete(null);
      await Promise.all([fetchSummary(), fetchLeads()]);
      onCallLogged?.();
    } catch (err: any) {
      alert(`Failed to delete lead: ${err?.message || "Unknown error"}`);
    } finally {
      setDeletingLead(false);
    }
  };

  // ─── 7. Temporary Absence Coverage / Delegation Handlers ──────────────────
  const handleOpenDelegateModal = async (lead: WorkflowLead) => {
    setLeadToDelegate(lead);
    setDelegateNotes("");
    let list = colleaguesList;
    if (list.length === 0) {
      list = await fetchShareableColleagues(lead.id);
    }
    const otherColleague = list.find(
      (e) => e.id !== lead.assigned_to_id && e.id !== user?.id
    );
    setDelegateTargetEmpId(otherColleague?.id);
  };

  const handleOpenBulkDelegateModal = async () => {
    setDelegateNotes("");
    setBulkDelegateModalOpen(true);
    let list = colleaguesList;
    if (list.length === 0) {
      list = await fetchShareableColleagues();
    }
    const otherColleague = list.find((e) => e.id !== user?.id);
    setDelegateTargetEmpId(otherColleague?.id);
  };

  const handleConfirmDelegate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadToDelegate || !delegateTargetEmpId) {
      alert("Please select a colleague to share with.");
      return;
    }
    try {
      setDelegatingLead(true);
      await api.leadWorkflow.delegateLead(leadToDelegate.id, {
        delegated_to_id: delegateTargetEmpId,
        notes: delegateNotes.trim() || undefined,
      });
      const targetEmp =
        colleaguesList.find((e) => e.id === delegateTargetEmpId) ||
        executivesList.find((e) => e.id === delegateTargetEmpId);
      setSuccessToast(`✓ Lead shared with ${targetEmp?.full_name || "colleague"} successfully.`);
      setTimeout(() => setSuccessToast(null), 4000);
      setLeadToDelegate(null);
      await Promise.all([fetchSummary(), fetchLeads()]);
    } catch (err: any) {
      alert(`Failed to share lead: ${err?.message || "Unknown error"}`);
    } finally {
      setDelegatingLead(false);
    }
  };

  const handleRevokeDelegation = async (lead: WorkflowLead) => {
    if (!confirm(`Take back lead "${lead.name}"?`)) {
      return;
    }
    try {
      await api.leadWorkflow.revokeDelegation(lead.id);
      setSuccessToast(`✓ Lead "${lead.name}" is back in your own list.`);
      setTimeout(() => setSuccessToast(null), 4000);
      await Promise.all([fetchSummary(), fetchLeads()]);
    } catch (err: any) {
      alert(`Failed to take back lead: ${err?.message || "Unknown error"}`);
    }
  };

  const handleBulkDelegateAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateTargetEmpId) {
      alert("Please select a colleague to share your leads with.");
      return;
    }
    try {
      setBulkDelegating(true);
      const res = await api.leadWorkflow.bulkDelegate({
        delegated_to_id: delegateTargetEmpId,
        notes: delegateNotes.trim() || undefined,
      });
      setSuccessToast(`✓ Shared ${res.delegated_count} active leads with ${res.delegated_to_name}!`);
      setTimeout(() => setSuccessToast(null), 4500);
      setBulkDelegateModalOpen(false);
      await Promise.all([fetchSummary(), fetchLeads()]);
    } catch (err: any) {
      alert(`Failed to share leads: ${err?.message || "Unknown error"}`);
    } finally {
      setBulkDelegating(false);
    }
  };

  const handleBulkRevokeAll = async () => {
    if (!confirm("Take back all your active leads from colleagues?")) {
      return;
    }
    try {
      setBulkRevoking(true);
      const res = await api.leadWorkflow.bulkRevokeDelegation({});
      setSuccessToast(`✓ Took back ${res.revoked_count} leads back to your own active list.`);
      setTimeout(() => setSuccessToast(null), 4500);
      await Promise.all([fetchSummary(), fetchLeads()]);
    } catch (err: any) {
      alert(`Failed to take back leads: ${err?.message || "Unknown error"}`);
    } finally {
      setBulkRevoking(false);
    }
  };

  // ─── 8. Lead Transfer & Handover Handlers (Admin / Sub-Admin Only) ────────
  const fetchTransferPreview = useCallback(async (empId: number) => {
    try {
      setLoadingTransferPreview(true);
      const data = await api.leadWorkflow.getTransferPreview(empId);
      setTransferPreview(data);
    } catch (err: any) {
      console.error("Failed to load transfer preview:", err);
      setTransferPreview(null);
    } finally {
      setLoadingTransferPreview(false);
    }
  }, []);

  const handleOpenTransferModal = (defaultFromId?: number) => {
    if (!isSupervisor) return;
    const initialFrom = defaultFromId || selectedEmployeeId || user?.id;
    setTransferFromEmpId(initialFrom);
    const other = executivesList.find((e) => e.id !== initialFrom);
    setTransferToEmpId(other?.id);
    if (selectedLeadIds.size > 0) {
      setTransferScope("selected");
    } else {
      setTransferScope("all");
    }
    setTransferReason("Employee resignation / Switched job");
    setTransferModalOpen(true);
    if (initialFrom) {
      fetchTransferPreview(initialFrom);
    }
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupervisor) return;
    if (!transferFromEmpId || !transferToEmpId) {
      alert("Please select both source and destination executives.");
      return;
    }
    if (transferFromEmpId === transferToEmpId) {
      alert("Source and destination executive cannot be the same person.");
      return;
    }

    try {
      setSubmittingTransfer(true);
      const payload: LeadTransferPayload = {
        from_employee_id: transferFromEmpId,
        to_employee_id: transferToEmpId,
        reason: transferReason.trim() || undefined,
      };

      if (transferScope === "selected") {
        payload.lead_ids = Array.from(selectedLeadIds);
      } else if (transferScope === "active_pipeline") {
        payload.statuses = ["hp", "p", "fup"];
      } else if (transferScope === "fair_lead") {
        payload.sources = ["fair_lead"];
      } else if (transferScope === "fb_lead") {
        payload.sources = ["fb_lead"];
      }

      const res = await api.leadWorkflow.transferLeads(payload);
      setSuccessToast(`✓ ${res.message}`);
      setTimeout(() => setSuccessToast(null), 5000);
      setTransferModalOpen(false);
      setSelectedLeadIds(new Set());
      await Promise.all([fetchSummary(), fetchLeads()]);
      onCallLogged?.();
    } catch (err: any) {
      alert(`Failed to transfer leads: ${err?.message || "Unknown error"}`);
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleOpenTransferHistory = async () => {
    if (!isSupervisor) return;
    setTransferHistoryModalOpen(true);
    setLoadingTransferHistory(true);
    try {
      const logs = await api.leadWorkflow.getTransferHistory({ limit: 50 });
      setTransferHistoryLogs(logs);
    } catch (err: any) {
      console.error("Failed to load transfer history:", err);
    } finally {
      setLoadingTransferHistory(false);
    }
  };

  const toggleSelectLead = (id: number) => {
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllOnPage = () => {
    if (selectedLeadIds.size === leads.length) {
      setSelectedLeadIds(new Set());
    } else {
      setSelectedLeadIds(new Set(leads.map((l) => l.id)));
    }
  };

  // Current category counts helper
  // All Leads box: the other boxes added up (they never share a lead)
  const allCounts: LeadStatusCounts | null = summary
    ? SOURCES.reduce<LeadStatusCounts>(
        (a, src) => {
          const c = summary[src.key];
          if (!c) return a;
          return {
            new: (a.new ?? 0) + (c.new ?? 0),
            hp: a.hp + c.hp,
            p: a.p + c.p,
            fup: a.fup + c.fup,
            ni: a.ni + c.ni,
            nr: a.nr + c.nr,
            total: a.total + c.total,
          };
        },
        { new: 0, hp: 0, p: 0, fup: 0, ni: 0, nr: 0, total: 0 }
      )
    : null;
  const currentCategoryCounts = summary ? (selectedSource === "all" ? allCounts : summary[selectedSource]) : null;

  return (
    <div className="space-y-5">
      {/* ── Toast Notification ────────────────────────────────────────────── */}
      {successToast && (
        <div className="fixed top-4 right-4 z-50 animate-in fade-in slide-in-from-top-3 duration-200">
          <div className="bg-emerald-800 text-white px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 border border-emerald-600 text-xs sm:text-sm font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>{successToast}</span>
          </div>
        </div>
      )}

      {/* ── Top Bar: Title & Action Buttons ────────────────────────────────── */}
      {/* phone: row 1 = refresh · share · transfer, row 2 = Fair Leads · New Lead */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-2xs">
        <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2 min-w-0">
          <PhoneCall className="w-5 h-5 shrink-0 text-emerald-600" />
          <span>Lead Dialing & Calling Workflow</span>
        </h2>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRefreshing(true);
                Promise.all([fetchSummary(), fetchLeads()]);
              }}
              disabled={refreshing}
              className="h-9 px-2.5 shrink-0 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition text-xs font-semibold flex items-center gap-1.5"
              title="Refresh list and counts"
            >
              <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin")} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {/* Absence / Leave Share Button */}
            <button
              type="button"
              onClick={handleOpenBulkDelegateModal}
              className="h-9 px-2.5 sm:px-3 min-w-0 flex-1 sm:flex-none justify-center whitespace-nowrap text-slate-700 hover:text-slate-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition text-xs font-semibold flex items-center gap-1.5"
              title="Share your leads with a colleague while on leave or absent"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span className="sm:hidden truncate">Share (Leave)</span>
              <span className="hidden sm:inline">Share Leads (Leave)</span>
            </button>

            {/* Permanent Handover / Transfer Leads (Admin & Sub-Admin Only) */}
            {isSupervisor && (
              <>
                <button
                  type="button"
                  onClick={() => handleOpenTransferModal()}
                  className="h-9 px-2.5 sm:px-3 min-w-0 flex-1 sm:flex-none justify-center whitespace-nowrap text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                  title="Transfer/Handover leads permanently when an employee switches jobs or resigns (Admin/Sub-Admin only)"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 shrink-0 text-indigo-600" />
                  <span className="sm:hidden truncate">Transfer</span>
                  <span className="hidden sm:inline">Transfer Leads</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenTransferHistory}
                  className="h-9 w-9 shrink-0 flex items-center justify-center text-slate-500 hover:text-indigo-800 bg-slate-100 hover:bg-indigo-50 rounded-xl transition"
                  title="View Lead Transfer Audit History"
                >
                  <History className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex gap-2">
            <button
              type="button"
              onClick={() => {
                setCreateForm((prev) => ({
                  ...prev,
                  source: addableSource(selectedSource),
                  assigned_to_id: selectedEmployeeId || user?.id,
                }));
                setCreateModalOpen(true);
              }}
              className={cn(
                "h-10 sm:h-9 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-3.5 rounded-xl transition text-sm sm:text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm",
                isSupervisor && !selectedEmployeeId && "col-span-2"
              )}
            >
              <Plus className="w-4 h-4" />
              <span>New Lead</span>
            </button>

            {(!isSupervisor || selectedEmployeeId) && (
              <button
                type="button"
                onClick={() => setFairSheetOpen(true)}
                className="h-10 sm:h-9 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white px-3.5 rounded-xl transition text-sm sm:text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
                title="Add many fair numbers at once"
              >
                <Plus className="w-4 h-4" />
                <span>Fair Leads</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 1. Category Switcher (Sources) ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {[ALL_SOURCE, ...SOURCES].map((src) => {
          const isSelected = selectedSource === src.key;
          const counts = src.key === "all" ? allCounts : summary ? summary[src.key] : null;
          const total = counts ? counts.total : 0;
          const Icon = src.icon;

          return (
            <button
              key={src.key}
              type="button"
              onClick={() => {
                setSelectedSource(src.key);
                setSelectedStatus("all"); // reset status filter when switching source
                requestAnimationFrame(() =>
                  listPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
                );
              }}
              className={cn(
                "px-2.5 py-2 rounded-xl border text-left transition-all relative overflow-hidden flex flex-col gap-1 group",
                isSelected
                  ? src.activeBg + " shadow-md"
                  : "bg-white hover:bg-slate-50 text-slate-800 border-slate-200"
              )}
            >
              {/* Row 1: icon, name, lead count */}
              <div className="flex items-center gap-1.5 w-full min-w-0">
                <div
                  className={cn(
                    "w-6 h-6 shrink-0 rounded-lg flex items-center justify-center transition-colors",
                    isSelected ? "bg-white/20 text-white" : "bg-slate-100 " + src.iconColor
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <span
                  className={cn(
                    "flex-1 min-w-0 truncate text-xs sm:text-[13px] font-bold",
                    isSelected ? "text-white" : "text-slate-900"
                  )}
                >
                  {src.label}
                </span>
                <span
                  className={cn(
                    "shrink-0 text-[11px] font-extrabold px-1.5 py-0.5 rounded-full border tabular-nums",
                    isSelected
                      ? src.badgeActiveBg
                      : "bg-slate-100 text-slate-700 border-slate-200"
                  )}
                  title={`${total} leads`}
                >
                  {total}
                </span>
              </div>

              {/* Row 2: stage counts */}
              <span
                className={cn(
                  "text-[10.5px] block truncate font-medium",
                  isSelected ? "text-white/85" : "text-slate-500"
                )}
              >
                {src.key === "new_assignment" || (src.key === "all" && (counts?.new || 0) > 0) ? `New: ${counts?.new || 0} • ` : ""}HP: {counts?.hp || 0} • P: {counts?.p || 0} • FUP: {counts?.fup || 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── 2. Inside Category: HP, P, FUP Status Chips with Live Counts ─────── */}
      <div ref={listPanelRef} className="scroll-mt-20 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
        {/* Leads View Filter */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5 flex-wrap">
          <div className="grid w-full grid-cols-3 gap-1.5 text-xs sm:flex sm:w-auto sm:items-center">
            <span className="hidden sm:inline font-bold text-slate-500 text-[11px] uppercase tracking-wider mr-1">View:</span>
            <button
              type="button"
              onClick={() => setDelegationFilter("all")}
              className={cn(
                "px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg font-bold text-xs transition truncate",
                delegationFilter === "all"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              )}
            >
              <span className="sm:hidden">All</span>
              <span className="hidden sm:inline">All Leads</span>
            </button>
            <button
              type="button"
              onClick={() => setDelegationFilter("owned_only")}
              className={cn(
                "px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg font-bold text-xs transition truncate",
                delegationFilter === "owned_only"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              )}
            >
              <span className="sm:hidden">My Own</span>
              <span className="hidden sm:inline">My Own Leads</span>
            </button>
            <button
              type="button"
              onClick={() => setDelegationFilter("delegated_to_me")}
              className={cn(
                "px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg font-bold text-xs transition flex items-center justify-center gap-1 sm:gap-1.5 min-w-0",
                delegationFilter === "delegated_to_me"
                  ? "bg-blue-600 text-white"
                  : "bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200"
              )}
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden truncate">Shared</span>
              <span className="hidden sm:inline">Shared with Me</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-bold text-slate-600 mr-1">Status Pool:</span>

            {/* All Statuses Chip */}
            <button
              type="button"
              onClick={() => setSelectedStatus("all")}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5",
                selectedStatus === "all"
                  ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200"
              )}
            >
              <span>All Active</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-white/25">
                {currentCategoryCounts?.total || 0}
              </span>
            </button>

            {/* HP, P, FUP Chips */}
            {(selectedSource === "new_assignment" || selectedSource === "all" ? BADGE_STATUSES : STATUSES).map((st) => {
              const isActive = selectedStatus === st.key;
              const count = currentCategoryCounts ? currentCategoryCounts[st.key as keyof typeof currentCategoryCounts] || 0 : 0;

              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setSelectedStatus(st.key)}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5",
                    isActive
                      ? st.chipBg + " shadow-xs"
                      : "bg-white text-slate-700 hover:bg-slate-50 border-slate-200"
                  )}
                >
                  <span>{st.fullLabel}</span>
                  <span
                    className={cn(
                      "text-[10px] font-extrabold px-1.5 py-0.2 rounded-full",
                      isActive ? "bg-black/10" : "bg-slate-100 text-slate-700"
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}

            {selectedSource === "new_assignment" && (
              <button
                type="button"
                onClick={handleCheckNewLeads}
                disabled={checkingCrm}
                className="px-3 py-1.5 rounded-xl text-xs font-bold border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100 transition flex items-center gap-1.5 disabled:opacity-60"
                title="Get leads the CRM assigned to you just now"
              >
                <RefreshCw className={cn("w-3.5 h-3.5", checkingCrm && "animate-spin")} />
                <span>{checkingCrm ? "Checking…" : "Check new leads"}</span>
              </button>
            )}
          </div>

          {/* Search box */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or phone..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
            />
          </div>
        </div>

        {/* ── 3. Leads List (Cards & Table) ─────────────────────────────────── */}
        {loading ? (
          <div className="py-12 text-center text-slate-500 space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600 mx-auto" />
            <p className="text-xs">Loading leads...</p>
          </div>
        ) : error ? (
          <div className="p-4 bg-rose-50 text-rose-700 text-xs rounded-xl border border-rose-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : leads.length === 0 ? (
          <div className="py-12 text-center text-slate-500 bg-slate-50/50 rounded-xl border border-dashed border-slate-200 space-y-2">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-semibold text-slate-700">No leads found in this pool</p>
            <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
              Click &quot;New Lead&quot; above to create a lead under this category, or switch status.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {/* Bulk Selection Bar (Admin & Sub-Admin Only) */}
            {isSupervisor && leads.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    id="select-all-leads"
                    checked={selectedLeadIds.size > 0 && selectedLeadIds.size === leads.length}
                    onChange={handleSelectAllOnPage}
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                  />
                  <label htmlFor="select-all-leads" className="text-slate-600 font-semibold cursor-pointer select-none">
                    {selectedLeadIds.size > 0
                      ? `${selectedLeadIds.size} of ${leads.length} selected on this page`
                      : `Select all on page (${leads.length})`}
                  </label>
                </div>

                {selectedLeadIds.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenTransferModal()}
                      className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Transfer ({selectedLeadIds.size}) Leads</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedLeadIds(new Set())}
                      className="text-slate-500 hover:text-slate-800 text-[11px] underline"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
            {leads.map((lead) => {
              const statusBadge =
                BADGE_STATUSES.find((s) => s.key === lead.status) || {
                  label: lead.status?.toUpperCase() || "NEW",
                  badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
                };

              const isDialed = (lead.total_calls_count || 0) > 0 || dialedLeadIds.has(lead.id);
              const callsCount = Math.max(lead.total_calls_count || 0, dialedLeadIds.has(lead.id) ? 1 : 0);

              return (
                <div
                  key={lead.id}
                  className="p-3 sm:p-3.5 hover:bg-slate-50/70 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  {/* Select Checkbox (Admin Only) */}
                  {isSupervisor && (
                    <label className="flex items-center cursor-pointer shrink-0 pt-0.5 sm:pt-0">
                      <input
                        type="checkbox"
                        checked={selectedLeadIds.has(lead.id)}
                        onChange={() => toggleSelectLead(lead.id)}
                        className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                        title="Select lead for handover"
                      />
                    </label>
                  )}

                  {/* Customer Info */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={cn("text-sm font-bold truncate min-w-0 max-w-full", lead.name?.trim() ? "text-slate-900" : "text-slate-400 italic")}>
                        {lead.name?.trim() || "Name pending"}
                      </span>
                      <span
                        className={cn(
                          "text-[10px] font-extrabold px-2 py-0.5 rounded-full border",
                          statusBadge.badgeClass
                        )}
                      >
                        {statusBadge.label}
                      </span>
                      <span className="text-[10.5px] text-slate-500 font-mono bg-slate-100 px-1.5 py-0.2 rounded">
                        {lead.phone}
                      </span>
                      {selectedSource === "all" && (
                        <span className="text-[10px] font-bold text-slate-600 bg-white border border-slate-300 px-1.5 py-0.5 rounded-full">
                          {sourceLabel(lead)}
                        </span>
                      )}
                      {(lead.source === "fair_lead" || lead.fair_name) && (
                        <span className="flex min-w-0 max-w-full items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full [overflow-wrap:anywhere]">
                          <Tent className="w-3 h-3" />
                          {lead.fair_name || "No fair"}
                        </span>
                      )}
                      <ExchangeChips lead={lead} />
                    </div>

                    {/* CRM details stay on the card after the lead moves to its own category */}
                    {(lead.crm_project || lead.crm_area || lead.crm_source || lead.crm_lead_code) && (
                      <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-semibold">
                        {lead.crm_project && (
                          <span className="flex items-center gap-1 text-rose-800 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-full">
                            <Building2 className="w-3 h-3" />
                            {lead.crm_project}
                          </span>
                        )}
                        {lead.crm_area && (
                          <span className="flex items-center gap-1 text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded-full">
                            <MapPin className="w-3 h-3" />
                            {lead.crm_area}
                          </span>
                        )}
                        {lead.crm_source && <span className="text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded-full">{lead.crm_source}</span>}
                        {lead.crm_lead_code && <span className="text-slate-400 font-mono">{lead.crm_lead_code}</span>}
                      </div>
                    )}

                    <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        <span>Added: {lead.lead_date}</span>
                      </span>

                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>
                          {lead.last_called_at
                            ? `Called: ${new Date(lead.last_called_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                            : "Not called yet"}
                        </span>
                      </span>

                      <span className="text-slate-400 font-medium">
                        Dials: <strong className="text-slate-700">{lead.total_calls_count}</strong>
                      </span>

                      {lead.assigned_to_name && (
                        <span className="text-slate-500">
                          Owner: <strong className="text-slate-700">{lead.assigned_to_name}</strong>
                        </span>
                      )}
                    </div>

                    {/* Sharing Status Pill */}
                    {lead.delegated_to_id ? (
                      <div className="flex items-center gap-2 flex-wrap text-xs pt-0.5">
                        {lead.assigned_to_id === user?.id ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                            <Share2 className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>Shared with: <strong>{lead.delegated_to_name}</strong></span>
                            {lead.delegation_notes && (
                              <span className="text-amber-700 font-normal italic">({lead.delegation_notes})</span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRevokeDelegation(lead)}
                              className="ml-1 text-amber-800 hover:text-amber-950 underline font-bold"
                              title="Take back lead to your list"
                            >
                              Take Back
                            </button>
                          </div>
                        ) : lead.delegated_to_id === user?.id ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-semibold">
                            <UserCheck className="w-3 h-3 text-blue-600 shrink-0" />
                            <span>Shared by: <strong>{lead.assigned_to_name}</strong></span>
                            {lead.delegation_notes && (
                              <span className="text-blue-700 font-normal italic">({lead.delegation_notes})</span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRevokeDelegation(lead)}
                              className="ml-1 text-blue-800 hover:text-blue-950 underline font-bold"
                              title="Return lead to owner"
                            >
                              Give Back
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-200 text-purple-900 text-[11px]">
                            <span>Owner: <strong>{lead.assigned_to_name}</strong></span>
                            <ArrowRight className="w-3 h-3 text-purple-400" />
                            <span>Shared with: <strong>{lead.delegated_to_name}</strong></span>
                            {lead.delegation_notes && (
                              <span className="text-purple-600 italic">({lead.delegation_notes})</span>
                            )}
                            {isSupervisor && (
                              <button
                                type="button"
                                onClick={() => handleRevokeDelegation(lead)}
                                className="ml-1 text-rose-600 hover:text-rose-800 underline font-bold"
                                title="Cancel sharing"
                              >
                                Take Back
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ) : null}

                    {/* Latest Remark Preview */}
                    {lead.call_logs && lead.call_logs.length > 0 && lead.call_logs[0]?.notes ? (
                      <div className="text-[11px] text-slate-700 bg-slate-50 p-2 rounded-xl border border-slate-200 flex items-start gap-1.5 mt-1">
                        <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <span className="font-bold text-slate-800">Latest Remark: </span>
                          <span className="italic text-slate-700 [overflow-wrap:anywhere]">&quot;{lead.call_logs[0].notes}&quot;</span>
                          {lead.call_logs[0].called_at && (
                            <span className="text-[10px] text-slate-400 block mt-0.5">
                              by {lead.call_logs[0].caller_name || "Executive"} •{" "}
                              {new Date(lead.call_logs[0].called_at).toLocaleString([], {
                                month: "short",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : lead.notes ? (
                      <p className="text-[11px] text-slate-600 italic bg-amber-50/60 p-1.5 rounded-lg border border-amber-100/60 mt-1 [overflow-wrap:anywhere]">
                        &quot;{lead.notes}&quot;
                      </p>
                    ) : null}
                  </div>

                  {/* Actions: Remarks History, Log Status, Dial Button */}
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center flex-wrap">
                    {/* Share Lead Button */}
                    {!lead.delegated_to_id && (lead.assigned_to_id === user?.id || isSupervisor) && (
                      <button
                        type="button"
                        onClick={() => handleOpenDelegateModal(lead)}
                        className="px-2.5 py-1.5 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition text-xs font-semibold flex items-center gap-1"
                        title="Share this lead with a colleague while you are away"
                      >
                        <Share2 className="w-3.5 h-3.5 text-slate-500" />
                        <span>Share Lead</span>
                      </button>
                    )}

                    {/* Onboard Button / Permanent Badge (Solid Colored) */}
                    {lead.is_onboarded ? (
                      <div
                        className="px-3 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-default select-none shadow-xs border border-emerald-700/20"
                        title={`Onboarded${lead.onboarded_at ? ` on ${formatReadableDate(lead.onboarded_at)}` : ""}${lead.onboarded_by_name ? ` by ${lead.onboarded_by_name}` : ""}`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-white shrink-0" />
                        <span>Onboarded</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenOnboardModal(lead)}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-xs border border-indigo-700/20"
                        title="Onboard this lead to external platform"
                      >
                        <UserPlus className="w-3.5 h-3.5 text-indigo-100 shrink-0" />
                        <span>Onboard</span>
                      </button>
                    )}

                    {/* View Remarks Button */}
                    <button
                      type="button"
                      onClick={() => handleOpenHistory(lead)}
                      className="px-2.5 py-1.5 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition text-xs font-semibold flex items-center gap-1.5"
                      title="View all remarks & call history"
                    >
                      <History className="w-3.5 h-3.5 text-slate-500" />
                      <span>Remarks</span>
                      {lead.call_logs && lead.call_logs.length > 0 && (
                        <span className="text-[10px] bg-slate-200 text-slate-800 font-extrabold px-1.5 py-0.2 rounded-full">
                          {lead.call_logs.length}
                        </span>
                      )}
                    </button>

                    {/* Lead Stage Update button */}
                    <button
                      type="button"
                      onClick={() => handleOpenOutcomeManually(lead)}
                      className="px-2.5 py-1.5 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition text-xs font-semibold"
                      title="Update lead stage and call status"
                    >
                      Lead Stage Update
                    </button>

                    {/* Dial / Dialed Button */}
                    {isDialed ? (
                      <button
                        type="button"
                        onClick={() => handleDial(lead)}
                        className="bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white px-3 py-1.5 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm border border-emerald-600/30"
                        title={`Dialed ${callsCount} time${callsCount > 1 ? "s" : ""}. Click to dial again.`}
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>{callsCount > 1 ? `Dialed (${callsCount})` : "Dialed"}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDial(lead)}
                        className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-3.5 py-1.5 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm"
                        title="Call this lead"
                      >
                        <Phone className="w-3.5 h-3.5 fill-current" />
                        <span>Dial</span>
                      </button>
                    )}

                    {/* WhatsApp Call / Chat Button (counts as dial) */}
                    <button
                      type="button"
                      onClick={() => handleWhatsAppDial(lead)}
                      className="bg-[#25D366] hover:bg-[#1ebe5d] active:scale-95 text-white p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl transition text-xs font-bold flex items-center gap-1 shadow-sm"
                      title="WhatsApp Call / Message (counts as dial)"
                      aria-label="WhatsApp Call"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        className="w-4 h-4 shrink-0"
                        aria-hidden="true"
                      >
                        <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.375c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.969S17.547 2 12.031 2zm5.813 14.125c-.25.703-1.438 1.344-2 1.422-.516.078-1.172.109-1.891-.125-.438-.141-1-.328-1.719-.641-3.016-1.297-4.984-4.328-5.141-4.531-.156-.203-1.234-1.641-1.234-3.125s.781-2.219 1.063-2.516c.281-.297.609-.375.813-.375.203 0 .406 0 .578.016.188.016.438-.078.688.531.25.609.859 2.094.938 2.25.078.156.125.344.016.547-.109.203-.156.344-.313.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.313.844 1.391 1.813 2.25 1.25 1.109 2.297 1.453 2.609 1.609.313.156.5.125.688-.078.188-.203.797-.922 1.016-1.234.219-.313.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.813-.172 1.516z" />
                      </svg>
                    </button>

                    {/* Admin Transfer Lead button */}
                    {isSupervisor && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLeadIds(new Set([lead.id]));
                          handleOpenTransferModal(lead.assigned_to_id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition text-xs"
                        title="Transfer this lead to another executive (Admin Only)"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Admin Delete Lead button */}
                    {isSupervisor && canDelete && (
                      <button
                        type="button"
                        onClick={() => setLeadToDelete(lead)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition text-xs"
                        title="Delete Lead (Admin Only)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {/* ── 4. After-Call Outcome Modal ──────────────────────────────────────── */}
      {callOutcomeModalOpen && activeCallLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            {/* Modal Header */}
            <div className="border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs uppercase tracking-wider mb-1">
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Lead Stage Update</span>
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {activeCallLead.name || activeCallLead.phone}
              </h3>
              <p className="text-xs text-slate-500 font-mono">
                {activeCallLead.phone}
                {callDurationSeconds !== undefined && (
                  <span className="ml-2 font-sans font-semibold text-emerald-600">
                    (~{callDurationSeconds}s elapsed)
                  </span>
                )}
              </p>
            </div>

            {/* Status Selectors (5 Options: HP, P, FUP, NI, NR) */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                Select Lead Stage / Status:
              </label>

              <div className="grid grid-cols-1 gap-2">
                {ALL_OUTCOME_STATUSES.map((st) => {
                  const isSelected = selectedOutcomeStatus === st.key;

                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => setSelectedOutcomeStatus(st.key)}
                      className={cn(
                        "p-2.5 rounded-xl border text-left transition flex items-center justify-between",
                        isSelected
                          ? st.color + " shadow-sm font-bold"
                          : "bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200"
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={cn(
                            "w-8 h-7 rounded-lg flex items-center justify-center font-extrabold text-xs shrink-0 border",
                            isSelected
                              ? "bg-white/20 text-white border-white/30"
                              : "bg-white text-slate-800 border-slate-300"
                          )}
                        >
                          {st.badge}
                        </span>
                        <div className="min-w-0">
                          <span className="text-xs font-bold block truncate">
                            {st.label}
                          </span>
                          <span
                            className={cn(
                              "text-[10px] block truncate",
                              isSelected ? "text-white/80" : "text-slate-500"
                            )}
                          >
                            {st.desc}
                          </span>
                        </div>
                      </div>

                      {isSelected && <CheckCircle2 className="w-4 h-4 shrink-0 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Call Note */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                  <span>Call Remarks / Customer Feedback</span>
                  {selectedOutcomeStatus === "nr" ? (
                    <span className="text-slate-400 font-normal text-[11px]">(Optional for NR)</span>
                  ) : (
                    <span className="text-rose-600 font-bold text-xs">* (Required)</span>
                  )}
                </label>
              </div>
              <textarea
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                placeholder={
                  selectedOutcomeStatus === "nr"
                    ? "Optional remarks for Not Reached (e.g. Ringing, phone switched off, line busy)..."
                    : "Mandatory: Enter client feedback, discussion points, budget, next steps..."
                }
                rows={3}
                required={selectedOutcomeStatus !== "nr"}
                className={cn(
                  "w-full p-2.5 text-xs bg-slate-50 border rounded-xl focus:outline-none focus:ring-2 text-slate-900 transition",
                  selectedOutcomeStatus !== "nr" && !callNotes.trim()
                    ? "border-rose-300 focus:ring-rose-400 bg-rose-50/20"
                    : "border-slate-200 focus:ring-emerald-500"
                )}
              />
              {selectedOutcomeStatus !== "nr" && !callNotes.trim() && (
                <p className="text-[11px] text-rose-600 mt-1 flex items-center gap-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>Remarks are mandatory for {selectedOutcomeStatus.toUpperCase()} status.</span>
                </p>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setCallOutcomeModalOpen(false);
                  setActiveCallLead(null);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmOutcome}
                disabled={submittingOutcome || (selectedOutcomeStatus !== "nr" && !callNotes.trim())}
                className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-4 py-2 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
              >
                {submittingOutcome ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Confirm & Update Stage</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 5. Create Lead Modal ─────────────────────────────────────────────── */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Create New Lead</h3>
                <p className="text-xs text-slate-500">
                  Add a prospective customer to your dialing inventory
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateLead} className="space-y-3.5">
              {/* Customer Name */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Customer Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={createForm.name}
                  onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                  placeholder="e.g. Mr. Rafiqul Islam"
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              {/* Phone Number */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Phone Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  value={createForm.phone}
                  onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                  placeholder="01XXXXXXXXX"
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              {/* Source & Initial Status Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Lead Source
                  </label>
                  <select
                    value={createForm.source}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        source: e.target.value as WorkflowLeadSource,
                      })
                    }
                    className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                  >
                    {SOURCES.filter((s) => !SERVER_ONLY_SOURCES.includes(s.key)).map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Initial Status
                  </label>
                  <select
                    value={createForm.status}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        status: e.target.value as WorkflowLeadStatus,
                      })
                    }
                    className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                  >
                    <option value="fup">FUP (Follow Up)</option>
                    <option value="p">P (Potential)</option>
                    <option value="hp">HP (High Potential)</option>
                  </select>
                </div>
              </div>

              {/* Admin: Assign to Executive dropdown */}
              {isSupervisor && (
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Assign to Sales Executive
                  </label>
                  <select
                    value={createForm.assigned_to_id || user?.id}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        assigned_to_id: Number(e.target.value),
                      })
                    }
                    className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 font-medium"
                  >
                    {executivesList.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({formatEmployeeId(emp.id, emp.created_at)}) -{" "}
                        {emp.designation || emp.role}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Initial Remarks */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Initial Remarks (Optional)
                </label>
                <textarea
                  value={createForm.notes}
                  onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })}
                  placeholder="e.g. Inquired about Kuakata luxury resort project..."
                  rows={2}
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={creatingLead}
                  className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-4 py-2 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {creatingLead ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create Lead</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 6. Admin Delete Confirmation Modal ────────────────────────────── */}
      {leadToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Lead</h3>
                <p className="text-xs text-slate-500">Admin Action</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to delete lead <strong className="text-slate-900">{leadToDelete.name || leadToDelete.phone}</strong> (<span className="font-mono">{leadToDelete.phone}</span>)? This will permanently remove this lead from the calling workflow.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setLeadToDelete(null)}
                disabled={deletingLead}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingLead}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-95 rounded-xl transition flex items-center gap-1.5 shadow-sm disabled:opacity-60"
              >
                {deletingLead ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Permanently</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 7. Lead Remarks & Activity History Modal (Mobile & Desktop) ────── */}
      {historyModalLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 text-slate-900 overflow-hidden">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3 bg-slate-50/70 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="text-base font-bold text-slate-900 truncate">
                    {historyModalLead.name || historyModalLead.phone}
                  </span>
                  {(() => {
                    const st = BADGE_STATUSES.find((s) => s.key === historyModalLead.status);
                    return (
                      <span
                        className={cn(
                          "text-[10px] font-extrabold px-2 py-0.5 rounded-full border",
                          st ? st.badgeClass : "bg-slate-100 text-slate-700 border-slate-200"
                        )}
                      >
                        {st?.label || historyModalLead.status.toUpperCase()}
                      </span>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-600 font-mono">
                  <span>{historyModalLead.phone}</span>
                  <a
                    href={`tel:${historyModalLead.phone}`}
                    className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200"
                  >
                    <Phone className="w-3 h-3 fill-current" />
                    <span>Call Now</span>
                  </a>
                </div>

                <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-2 flex-wrap">
                  {historyModalLead.assigned_to_name && (
                    <span className="flex items-center gap-1">
                      <UserCheck className="w-3 h-3 text-slate-400" />
                      <span>
                        Executive: <strong className="text-slate-700">{historyModalLead.assigned_to_name}</strong>
                      </span>
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    <span>Added: {historyModalLead.lead_date}</span>
                  </span>
                  <span>
                    Dials: <strong className="text-slate-700">{historyModalLead.total_calls_count}</strong>
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setHistoryModalLead(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Remarks Timeline */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1 min-h-[180px]">
              {historyLoading ? (
                <div className="py-8 text-center text-slate-500 space-y-2">
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-600 mx-auto" />
                  <p className="text-xs">Loading remarks history...</p>
                </div>
              ) : historyLogs.length === 0 ? (
                <div className="py-8 text-center text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200 p-4 space-y-2">
                  <MessageSquare className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs font-semibold text-slate-700">No call remarks recorded yet</p>
                  <p className="text-[11px] text-slate-400">
                    When calls are placed and status is logged, detailed customer feedback and timestamps will appear here.
                  </p>
                  {historyModalLead.notes && (
                    <div className="text-left mt-3 pt-3 border-t border-slate-200 text-xs">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Initial Remark on Creation:</p>
                      <p className="text-slate-700 italic bg-white p-2 rounded-lg border border-slate-200 mt-1">
                        &quot;{historyModalLead.notes}&quot;
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500 pb-1 border-b border-slate-100">
                    <span className="font-bold text-slate-700">
                      All Customer Remarks &amp; Updates ({historyLogs.length})
                    </span>
                    <span className="text-[11px]">Newest first</span>
                  </div>

                  {historyLogs.map((log) => {
                    const toStatusObj = ALL_OUTCOME_STATUSES.find((s) => s.key === log.to_status);
                    const fromStatusObj = ALL_OUTCOME_STATUSES.find((s) => s.key === log.from_status);

                    return (
                      <div
                        key={log.id}
                        className="p-3 bg-slate-50/80 rounded-xl border border-slate-200 space-y-2 hover:bg-slate-50 transition"
                      >
                        {/* Top line: Date, Time & Caller */}
                        <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                          <div className="flex items-center gap-1.5 text-slate-700 font-semibold">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            <span>
                              {log.called_at
                                ? new Date(log.called_at).toLocaleString([], {
                                    year: "numeric",
                                    month: "short",
                                    day: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })
                                : "N/A"}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 text-[11px] text-slate-600 font-medium">
                            <UserCheck className="w-3 h-3 text-slate-400" />
                            <span>{log.caller_name || "Sales Executive"}</span>
                          </div>
                        </div>

                        {/* Middle line: Status Transition & Duration */}
                        <div className="flex items-center gap-2 flex-wrap text-[11px]">
                          <span className="text-slate-500">Status:</span>
                          {log.from_status && (
                            <>
                              <span className="font-bold text-slate-600 bg-slate-200 px-1.5 py-0.5 rounded">
                                {fromStatusObj?.badge || log.from_status.toUpperCase()}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-400" />
                            </>
                          )}
                          <span
                            className={cn(
                              "font-bold px-2 py-0.5 rounded text-white text-[11px]",
                              toStatusObj?.key === "hp"
                                ? "bg-emerald-600"
                                : toStatusObj?.key === "p"
                                ? "bg-blue-600"
                                : toStatusObj?.key === "fup"
                                ? "bg-amber-600"
                                : toStatusObj?.key === "ni"
                                ? "bg-rose-600"
                                : "bg-slate-600"
                            )}
                          >
                            {toStatusObj?.badge || log.to_status.toUpperCase()} - {toStatusObj?.label || ""}
                          </span>

                          {log.call_duration_seconds !== null &&
                            log.call_duration_seconds !== undefined &&
                            log.call_duration_seconds > 0 && (
                              <span className="text-slate-400 font-mono text-[10.5px]">
                                ({log.call_duration_seconds}s)
                              </span>
                            )}
                        </div>

                        {/* Bottom: Remarks text */}
                        {log.notes ? (
                          <div className="bg-white p-2.5 rounded-lg border border-slate-200 text-xs text-slate-800 leading-relaxed font-sans">
                            <span className="font-bold text-slate-500 text-[10.5px] uppercase block mb-0.5">
                              Remarks / Feedback:
                            </span>
                            &quot;{log.notes}&quot;
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 italic">
                            No remarks recorded (e.g. Not Reached).
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer with Quick Log Action */}
            <div className="p-3 sm:p-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setHistoryModalLead(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 rounded-xl transition"
              >
                Close
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const lead = historyModalLead;
                    setHistoryModalLead(null);
                    handleOpenOutcomeManually(lead);
                  }}
                  className="px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition flex items-center gap-1.5 shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Lead Stage Update</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const lead = historyModalLead;
                    setHistoryModalLead(null);
                    handleDial(lead);
                  }}
                  className="px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition flex items-center gap-1.5 shadow-sm"
                >
                  <Phone className="w-3.5 h-3.5 fill-current" />
                  <span>Dial Now</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── 8. Single Lead Share Modal ───────────────────────────────────── */}
      {leadToDelegate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
                  <Share2 className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Share Lead with Colleague</h3>
                  <p className="text-xs text-slate-500">Let a colleague call this client while you are away</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLeadToDelegate(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">{leadToDelegate.name || leadToDelegate.phone}</span>
                <span className="font-mono text-slate-500">{leadToDelegate.phone}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Lead stays under original owner ({leadToDelegate.assigned_to_name || "You"}). Your colleague can call and update remarks until you take it back.
              </p>
            </div>

            <form onSubmit={handleConfirmDelegate} className="space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Select Group Colleague, TL, or CO to Share with <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={delegateTargetEmpId || ""}
                  onChange={(e) => setDelegateTargetEmpId(Number(e.target.value))}
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 font-medium"
                >
                  <option value="" disabled>
                    {loadingColleagues
                      ? "-- Loading group colleagues... --"
                      : colleaguesList.filter((e) => e.id !== leadToDelegate.assigned_to_id && e.id !== user?.id).length === 0
                      ? "-- No other group members found --"
                      : "-- Select Group Colleague / Leader --"}
                  </option>
                  {colleaguesList
                    .filter((e) => e.id !== leadToDelegate.assigned_to_id && e.id !== user?.id)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({formatEmployeeId(emp.id, emp.created_at)}) - {emp.designation || emp.role?.toUpperCase()}{emp.team_name ? ` • ${emp.team_name}` : ""}
                      </option>
                    ))}
                </select>
                {colleaguesList.filter((e) => e.id !== leadToDelegate.assigned_to_id && e.id !== user?.id).length === 0 && !loadingColleagues && (
                  <p className="mt-1.5 text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200">
                    No other colleagues found in your group. Contact your TL or Admin to assign team members.
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Short Remark for Colleague (Optional)
                </label>
                <input
                  type="text"
                  value={delegateNotes}
                  onChange={(e) => setDelegateNotes(e.target.value)}
                  placeholder="e.g. Please call Friday, client is interested in 3-bed flat..."
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setLeadToDelegate(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={delegatingLead || !delegateTargetEmpId}
                  className="bg-amber-600 hover:bg-amber-700 active:scale-95 text-white px-4 py-2 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {delegatingLead ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Sharing...</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share Lead</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 9. Bulk Absence / Leave Share Modal ─────────────────────────────── */}
      {bulkDelegateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
                  <Share2 className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Share Leads (On Leave)</h3>
                  <p className="text-xs text-slate-500">Share active leads with a colleague while you are away</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkDelegateModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Temporary Calling Help</span>
              </p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Going on leave or absent? Share your active leads with a colleague so client calls aren&apos;t missed. When you return to work, click &quot;Take Back All Leads&quot; to cancel sharing instantly.
              </p>
            </div>

            <form onSubmit={handleBulkDelegateAll} className="space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Select Group Colleague, TL, or CO to Share with <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={delegateTargetEmpId || ""}
                  onChange={(e) => setDelegateTargetEmpId(Number(e.target.value))}
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 font-medium"
                >
                  <option value="" disabled>
                    {loadingColleagues
                      ? "-- Loading group colleagues... --"
                      : colleaguesList.filter((e) => e.id !== user?.id).length === 0
                      ? "-- No other group members found --"
                      : "-- Select Group Colleague / Leader --"}
                  </option>
                  {colleaguesList
                    .filter((e) => e.id !== user?.id)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({formatEmployeeId(emp.id, emp.created_at)}) - {emp.designation || emp.role?.toUpperCase()}{emp.team_name ? ` • ${emp.team_name}` : ""}
                      </option>
                    ))}
                </select>
                {colleaguesList.filter((e) => e.id !== user?.id).length === 0 && !loadingColleagues && (
                  <p className="mt-1.5 text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200">
                    No other colleagues found in your group. Contact your TL or Admin to assign team members.
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Leave Dates / Remark (Optional)
                </label>
                <input
                  type="text"
                  value={delegateNotes}
                  onChange={(e) => setDelegateNotes(e.target.value)}
                  placeholder="e.g. On leave Nov 19 - Nov 21"
                  className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleBulkRevokeAll}
                  disabled={bulkRevoking}
                  className="px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition flex items-center gap-1"
                  title="Take back all your leads from colleagues"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Take Back All Leads</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkDelegateModalOpen(false)}
                    className="px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={bulkDelegating || !delegateTargetEmpId}
                    className="bg-amber-600 hover:bg-amber-700 active:scale-95 text-white px-3.5 py-2 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    {bulkDelegating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Sharing...</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Share All Leads</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 10. Lead Transfer & Handover Modal (Admin / Sub-Admin Only) ─────── */}
      {isSupervisor && transferModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                  <ArrowRightLeft className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <span>Lead Transfer &amp; Handover</span>
                    <span className="text-[10px] bg-indigo-100 text-indigo-800 font-extrabold px-2 py-0.5 rounded-full uppercase">
                      Admin Only
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Permanently reassign lead ownership for employee job switches, resignations, or team handovers.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmTransfer} className="space-y-4">
              {/* Step 1: From Executive (Current Owner) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  1. From Executive (Current Lead Owner) <span className="text-rose-500">*</span>
                </label>
                <select
                  value={transferFromEmpId || ""}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setTransferFromEmpId(id);
                    if (id === transferToEmpId) {
                      const other = executivesList.find((x) => x.id !== id);
                      setTransferToEmpId(other?.id);
                    }
                  }}
                  className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                >
                  <option value="">-- Select Source Employee --</option>
                  {executivesList.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name} ({emp.role}) • {formatEmployeeId(emp.id)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Source Employee Live Portfolio Summary Card */}
              {loadingTransferPreview ? (
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  <span>Loading executive&apos;s lead portfolio...</span>
                </div>
              ) : transferPreview ? (
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700">Current Lead Portfolio:</span>
                    <span className="font-extrabold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full text-[11px]">
                      {transferPreview.total_leads} Total Active Leads
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                    <div className="bg-rose-50 border border-rose-200 p-1.5 rounded-lg text-rose-800">
                      <div className="font-bold">{transferPreview.hp_count}</div>
                      <div className="text-[9.5px] uppercase font-semibold">HP (Hot)</div>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 p-1.5 rounded-lg text-amber-800">
                      <div className="font-bold">{transferPreview.p_count}</div>
                      <div className="text-[9.5px] uppercase font-semibold">P (Warm)</div>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 p-1.5 rounded-lg text-blue-800">
                      <div className="font-bold">{transferPreview.fup_count}</div>
                      <div className="text-[9.5px] uppercase font-semibold">FUP</div>
                    </div>
                  </div>

                  {Object.keys(transferPreview.source_counts).length > 0 && (
                    <div className="text-[10.5px] text-slate-500 flex items-center gap-2 flex-wrap pt-0.5">
                      <span>Sources:</span>
                      {Object.entries(transferPreview.source_counts).map(([src, cnt]) => (
                        <span key={src} className="bg-white border border-slate-200 px-1.5 py-0.5 rounded text-slate-700 font-mono">
                          {src.replace("_", " ")}: <strong>{cnt}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Step 2: To Executive (New Recipient) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  2. To Executive (New Owner) <span className="text-rose-500">*</span>
                </label>
                <select
                  value={transferToEmpId || ""}
                  onChange={(e) => setTransferToEmpId(Number(e.target.value))}
                  className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                >
                  <option value="">-- Select Destination Employee --</option>
                  {executivesList
                    .filter((emp) => emp.id !== transferFromEmpId)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({emp.role}) • {formatEmployeeId(emp.id)}
                      </option>
                    ))}
                </select>
              </div>

              {/* Step 3: Transfer Scope Selection */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  3. Select Transfer Scope
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className={cn(
                    "p-2.5 rounded-xl border cursor-pointer transition flex items-start gap-2",
                    transferScope === "all" ? "bg-indigo-50/70 border-indigo-300 text-indigo-950 font-bold" : "bg-white border-slate-200 text-slate-700"
                  )}>
                    <input
                      type="radio"
                      name="transferScope"
                      checked={transferScope === "all"}
                      onChange={() => setTransferScope("all")}
                      className="mt-0.5 text-indigo-600 cursor-pointer"
                    />
                    <div>
                      <div>All Leads (Complete Handover)</div>
                      <div className="text-[10px] text-slate-500 font-normal">Best for resignation / job switch</div>
                    </div>
                  </label>

                  <label className={cn(
                    "p-2.5 rounded-xl border cursor-pointer transition flex items-start gap-2",
                    transferScope === "active_pipeline" ? "bg-indigo-50/70 border-indigo-300 text-indigo-950 font-bold" : "bg-white border-slate-200 text-slate-700"
                  )}>
                    <input
                      type="radio"
                      name="transferScope"
                      checked={transferScope === "active_pipeline"}
                      onChange={() => setTransferScope("active_pipeline")}
                      className="mt-0.5 text-indigo-600 cursor-pointer"
                    />
                    <div>
                      <div>Active Pipeline Only</div>
                      <div className="text-[10px] text-slate-500 font-normal">HP, P &amp; FUP leads only</div>
                    </div>
                  </label>

                  <label className={cn(
                    "p-2.5 rounded-xl border cursor-pointer transition flex items-start gap-2",
                    transferScope === "fair_lead" ? "bg-indigo-50/70 border-indigo-300 text-indigo-950 font-bold" : "bg-white border-slate-200 text-slate-700"
                  )}>
                    <input
                      type="radio"
                      name="transferScope"
                      checked={transferScope === "fair_lead"}
                      onChange={() => setTransferScope("fair_lead")}
                      className="mt-0.5 text-indigo-600 cursor-pointer"
                    />
                    <div>
                      <div>Fair Leads Only</div>
                      <div className="text-[10px] text-slate-500 font-normal">Leads sourced from real estate fairs</div>
                    </div>
                  </label>

                  {selectedLeadIds.size > 0 && (
                    <label className={cn(
                      "p-2.5 rounded-xl border cursor-pointer transition flex items-start gap-2",
                      transferScope === "selected" ? "bg-indigo-50/70 border-indigo-300 text-indigo-950 font-bold" : "bg-white border-slate-200 text-slate-700"
                    )}>
                      <input
                        type="radio"
                        name="transferScope"
                        checked={transferScope === "selected"}
                        onChange={() => setTransferScope("selected")}
                        className="mt-0.5 text-indigo-600 cursor-pointer"
                      />
                      <div>
                        <div>Selected Leads ({selectedLeadIds.size})</div>
                        <div className="text-[10px] text-slate-500 font-normal">Only checkboxes checked on table</div>
                      </div>
                    </label>
                  )}
                </div>
              </div>

              {/* Step 4: Transfer Reason & Quick Chips */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  4. Reason / Handover Notes
                </label>
                <input
                  type="text"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="e.g. Employee resignation handover / switched job"
                  className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span className="text-[10px] text-slate-400">Quick chips:</span>
                  {[
                    "Employee resignation / Switched job",
                    "Team Reallocation",
                    "Performance Reassignment",
                    "Long-term Absence Handover",
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setTransferReason(chip)}
                      className="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded-md transition"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Preservation Notice */}
              <div className="p-2.5 bg-indigo-50/60 rounded-xl border border-indigo-100 text-[11px] text-indigo-900 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Client History Protected:</strong> All previous call logs, remarks, and feedback timestamps will be preserved and visible to the new executive.
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 rounded-xl transition"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={submittingTransfer || !transferFromEmpId || !transferToEmpId || transferFromEmpId === transferToEmpId}
                  className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white px-4 py-2 rounded-xl transition text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {submittingTransfer ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Transferring Leads...</span>
                    </>
                  ) : (
                    <>
                      <ArrowRightLeft className="w-4 h-4" />
                      <span>Confirm &amp; Transfer Leads</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 11. Lead Transfer History Audit Modal (Admin / Sub-Admin Only) ──── */}
      {isSupervisor && transferHistoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    Lead Transfer Audit History
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Official log of all lead reassignments and handovers.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferHistoryModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            {loadingTransferHistory ? (
              <div className="py-12 text-center text-slate-500 space-y-2">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-600 mx-auto" />
                <p className="text-xs">Loading transfer history...</p>
              </div>
            ) : transferHistoryLogs.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs">
                No lead transfers have been recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                {transferHistoryLogs.map((log) => (
                  <div key={log.id} className="p-3 space-y-1 hover:bg-slate-50 transition">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <span>{log.lead_name || `Lead #${log.lead_id}`}</span>
                        {log.lead_phone && (
                          <span className="text-[10.5px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded">
                            {log.lead_phone}
                          </span>
                        )}
                        {log.lead_status_at_transfer && (
                          <span className="text-[10px] font-extrabold uppercase bg-slate-200 text-slate-800 px-1.5 py-0.2 rounded">
                            {log.lead_status_at_transfer}
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] text-slate-400">
                        {new Date(log.transferred_at).toLocaleString([], {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-slate-600 flex-wrap">
                      <span>From: <strong className="text-slate-800">{log.from_employee_name || `#${log.from_employee_id}`}</strong></span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span>To: <strong className="text-indigo-700">{log.to_employee_name || `#${log.to_employee_id}`}</strong></span>
                      <span className="text-slate-400">• By Admin: <strong className="text-slate-700">{log.transferred_by_name || `#${log.transferred_by_id}`}</strong></span>
                    </div>

                    {log.reason && (
                      <div className="text-[11px] text-slate-500 italic bg-slate-50 px-2 py-1 rounded">
                        Reason: &quot;{log.reason}&quot;
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setTransferHistoryModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 rounded-xl transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 9. Onboard Lead Confirmation Modal (Mobile Optimized) ──────────── */}
      {onboardModalOpen && leadToOnboard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4 text-slate-900">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5 text-indigo-600" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Confirm Lead Onboarding
                  </h3>
                  <p className="text-xs text-slate-500">
                    Send lead to external web app platform
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={onboardingLead}
                onClick={() => setOnboardModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Lead Details Card */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">Customer Name:</span>
                <span className="font-bold text-slate-900 text-sm">{leadToOnboard.name || leadToOnboard.phone}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">Phone Number:</span>
                <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                  {leadToOnboard.phone}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">Current Stage:</span>
                <span className="font-bold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                  {leadToOnboard.status}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">Lead Owner:</span>
                <span className="font-semibold text-slate-700">
                  {leadToOnboard.assigned_to_name || `User #${leadToOnboard.assigned_to_id}`}
                </span>
              </div>
            </div>

            {/* Irreversible Warning Box */}
            <div className="p-3 bg-amber-50/90 border border-amber-200/80 rounded-xl text-amber-900 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Permanent & Irreversible Action</span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-amber-800">
                Are you sure you want to onboard this lead? Once confirmed, it will be pushed via API to your other web app platform and <strong>cannot be canceled or undone</strong>.
              </p>
            </div>

            {/* Status Feedback Toast/Message */}
            {onboardMessage && (
              <div
                className={cn(
                  "p-3 rounded-xl text-xs font-semibold flex items-center gap-2",
                  onboardMessage.type === "success"
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-rose-50 text-rose-800 border border-rose-200"
                )}
              >
                {onboardMessage.type === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{onboardMessage.text}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={onboardingLead}
                onClick={() => setOnboardModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={onboardingLead}
                onClick={handleConfirmOnboard}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 rounded-xl transition shadow-sm flex items-center gap-1.5 disabled:opacity-50"
              >
                {onboardingLead ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Onboarding...</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Confirm & Onboard</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Fair Leads: many numbers at once, name / stage later ───────────── */}
      <FairLeadsSheet
        open={fairSheetOpen}
        employeeId={isSupervisor ? selectedEmployeeId : undefined}
        onClose={() => setFairSheetOpen(false)}
        onSaved={() => {
          void Promise.all([fetchSummary(), fetchLeads()]);
        }}
      />
    </div>
  );
}
