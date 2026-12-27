"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import {
  Sliders,
  PhoneCall,
  Link2,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Alert,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { FairsSection } from "@/components/settings/fairs-section";
import { CrmSyncSection } from "@/components/settings/crm-sync-section";
import { MeetingFeedSection } from "@/components/settings/meeting-feed-section";
import { LeadExchangeSection } from "@/components/settings/lead-exchange-section";
import { TargetsSection } from "@/components/settings/targets-section";
import { DailyTarget, User } from "@/types";

function SettingsContent() {
  // Targets state
  const [targets, setTargets] = useState<DailyTarget[]>([]);
  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);

  // KPI Credit Rules State (Per-Meeting / Visit / Fair Duty)
  const [indoorCredit, setIndoorCredit] = useState<string>("30");
  const [outdoorCredit, setOutdoorCredit] = useState<string>("60");
  const [fairHourlyCredit, setFairHourlyCredit] = useState<string>("33");
  const [fairFullDayHours, setFairFullDayHours] = useState<string>("5");
  const [savingKpiRules, setSavingKpiRules] = useState(false);

  // External Integration Webhook State (Lead Onboarding)
  const [onboardWebhookUrl, setOnboardWebhookUrl] = useState<string>("");
  const [onboardApiKey, setOnboardApiKey] = useState<string>("");
  /** Deed requests: own URL if the portal wants one, else the Webhook URL (same key) */
  const [deedRequestUrl, setDeedRequestUrl] = useState<string>("");
  const [savingWebhook, setSavingWebhook] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setStatusMessage(null);
    try {
      const [targetsData, employeesData, kpiRules, integrations] = await Promise.all([
        api.settings.getTargets(),
        api.employees.list({ is_active: true, limit: 500 }),
        api.settings.getSystemSettings("kpi_rules").catch(() => []),
        api.settings.getSystemSettings("integrations").catch(() => []),
      ]);
      setTargets(Array.isArray(targetsData) ? targetsData : []);
      setEmployees(Array.isArray(employeesData) ? employeesData : []);
      if (Array.isArray(kpiRules)) {
        const indoor = kpiRules.find((r) => r.key === "indoor_cx_call_credit");
        const outdoor = kpiRules.find((r) => r.key === "outdoor_visit_call_credit");
        const fairHourly = kpiRules.find((r) => r.key === "fair_duty_hourly_credit");
        const fairFullDay = kpiRules.find((r) => r.key === "fair_duty_full_day_hours");
        if (indoor?.value) setIndoorCredit(indoor.value);
        if (outdoor?.value) setOutdoorCredit(outdoor.value);
        if (fairHourly?.value) setFairHourlyCredit(fairHourly.value);
        if (fairFullDay?.value) setFairFullDayHours(fairFullDay.value);
      }
      if (Array.isArray(integrations)) {
        const webhookUrl = integrations.find((r) => r.key === "onboard_webhook_url");
        const apiKey = integrations.find((r) => r.key === "onboard_api_key");
        if (webhookUrl?.value) setOnboardWebhookUrl(webhookUrl.value);
        if (apiKey?.value) setOnboardApiKey(apiKey.value);
        const deedUrl = integrations.find((r) => r.key === "deed_request_url");
        if (deedUrl?.value) setDeedRequestUrl(deedUrl.value);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({
          type: "error",
          text: "Failed to load system settings and targets.",
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const reloadTargets = async () => {
    try {
      setTargets(await api.settings.getTargets());
    } catch {
      setStatusMessage({ type: "error", text: "Could not reload targets." });
    }
  };

  const handleSaveKpiRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKpiRules(true);
    setStatusMessage(null);
    try {
      await Promise.all([
        api.settings.updateSystemSetting({
          namespace: "kpi_rules",
          key: "indoor_cx_call_credit",
          value: indoorCredit || "30",
          description: "Calls deducted from target per indoor CX meeting",
        }),
        api.settings.updateSystemSetting({
          namespace: "kpi_rules",
          key: "outdoor_visit_call_credit",
          value: outdoorCredit || "60",
          description: "Calls deducted from target per outdoor visit",
        }),
        api.settings.updateSystemSetting({
          namespace: "kpi_rules",
          key: "fair_duty_hourly_credit",
          value: fairHourlyCredit || "33",
          description: "Calls deducted per hour of fair duty when returning early (3h shift = ~100 calls)",
        }),
        api.settings.updateSystemSetting({
          namespace: "kpi_rules",
          key: "fair_duty_full_day_hours",
          value: fairFullDayHours || "5",
          description: "Hours at fair (or return >= 4:30 PM) for 100% target waiver (0 call target)",
        }),
      ]);
      setStatusMessage({
        type: "success",
        text: "KPI Call Quota Credit rules updated successfully (Per-Visit/Meeting active).",
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({ type: "error", text: "Failed to update KPI credit rules." });
      }
    } finally {
      setSavingKpiRules(false);
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWebhook(true);
    setStatusMessage(null);
    try {
      await Promise.all([
        api.settings.updateSystemSetting({
          namespace: "integrations",
          key: "onboard_webhook_url",
          value: onboardWebhookUrl.trim(),
          description: "Target URL on external platform to receive onboarded leads via HTTP POST",
        }),
        api.settings.updateSystemSetting({
          namespace: "integrations",
          key: "onboard_api_key",
          value: onboardApiKey.trim(),
          description: "Secret API token sent in Bearer and X-API-Key headers to authenticate webhook",
        }),
        api.settings.updateSystemSetting({
          namespace: "integrations",
          key: "deed_request_url",
          value: deedRequestUrl.trim(),
          description: "Optional URL for deed requests (event lead.deed_requested); blank = the Webhook URL",
        }),
      ]);
      setStatusMessage({
        type: "success",
        text: "External Web App Onboarding integration settings saved successfully.",
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setStatusMessage({ type: "error", text: err.message });
      } else {
        setStatusMessage({ type: "error", text: "Failed to save webhook settings." });
      }
    } finally {
      setSavingWebhook(false);
    }
  };

  return (
    <DashboardLayout
      title="Settings & Targets"
      subtitle="Configure daily employee KPI targets, business parameters, and system labels"
      adminOnly
    >
      <div className="space-y-6">
        {/* ── Status Feedback Alert ────────────────────────────────────────── */}
        {statusMessage && (
          <Alert
            type={statusMessage.type}
            onDismiss={() => setStatusMessage(null)}
          >
            {statusMessage.text}
          </Alert>
        )}

        {/* ── Targets: calls and sales are set separately ─────────────────── */}
        <div className="space-y-4">
          {(["call", "sales"] as const).map((kind) => (
            <TargetsSection
              key={kind}
              kind={kind}
              targets={targets}
              employees={employees}
              loading={loading}
              onChanged={reloadTargets}
              onStatus={setStatusMessage}
            />
          ))}
        </div>

        {/* ── Meeting Call Quota Credit Rules (Once-Per-Day) ─────────────── */}
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <PhoneCall className="w-4 h-4 text-emerald-700" />
                  Meeting Call Quota Credit Rules
                </CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure call reduction credits granted for customer meetings & outdoor visits
                </p>
              </div>
              <Badge variant="success" className="text-[10px] w-fit">
                Per-Visit/Meeting Active
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveKpiRules} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-900">Indoor CX Meeting Credit</label>
                    <span className="text-[10px] text-slate-500">calls deducted / meeting</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={indoorCredit}
                    onChange={(e) => setIndoorCredit(e.target.value)}
                    placeholder="30"
                    className="w-full border border-slate-300 rounded px-3 py-2 text-xs font-semibold font-mono text-slate-800 focus:ring-1 focus:ring-green-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500">
                    Deducts calls per Indoor CX meeting conducted (e.g. 2 meetings = 60 calls deducted).
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-900">Outdoor Client Visit Credit</label>
                    <span className="text-[10px] text-slate-500">calls deducted / visit</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={outdoorCredit}
                    onChange={(e) => setOutdoorCredit(e.target.value)}
                    placeholder="60"
                    className="w-full border border-slate-300 rounded px-3 py-2 text-xs font-semibold font-mono text-slate-800 focus:ring-1 focus:ring-green-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500">
                    Deducts calls per outdoor client/site visit (e.g. 1 visit = 60 calls, 2 visits = 120 calls deducted).
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-900">Fair Duty Hourly Credit (Early Return)</label>
                    <span className="text-[10px] text-slate-500">calls deducted / hour</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={fairHourlyCredit}
                    onChange={(e) => setFairHourlyCredit(e.target.value)}
                    placeholder="33"
                    className="w-full border border-slate-300 rounded px-3 py-2 text-xs font-semibold font-mono text-slate-800 focus:ring-1 focus:ring-green-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500">
                    If employee leaves fair early: deducts calls per hour spent at fair (e.g. 33 calls/hr = 100 calls deducted for a 3-hour shift).
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-900">Fair Duty Full-Day Threshold</label>
                    <span className="text-[10px] text-slate-500">hours for 0 call target</span>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    step="0.5"
                    value={fairFullDayHours}
                    onChange={(e) => setFairFullDayHours(e.target.value)}
                    placeholder="5"
                    className="w-full border border-slate-300 rounded px-3 py-2 text-xs font-semibold font-mono text-slate-800 focus:ring-1 focus:ring-green-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500">
                    If fair duty is 5+ hours or return time is at/after 4:30 PM: 100% of daily call target is waived (remaining target = 0).
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-500">
                  Rules apply automatically to daily report targets and leaderboard KPI score calculations.
                </p>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={savingKpiRules}
                  disabled={savingKpiRules}
                >
                  Save Credit Rules
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* ── Fairs (executives pick one when saving fair numbers) ─────────── */}
        <FairsSection />

        <CrmSyncSection />
        <LeadExchangeSection />
        <MeetingFeedSection />

        {/* ── Lead Onboarding Integration (Clean & Minimal) ───────────────── */}
        <Card>
          <CardHeader className="pb-2.5">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                  <Link2 className="w-4 h-4 text-indigo-600" />
                  Lead Onboarding API
                </CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Webhook endpoint to sync onboarded leads to your other app
                </p>
              </div>
              <span className="text-[10.5px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-full">
                HTTP POST
              </span>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <form onSubmit={handleSaveWebhook} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Target Webhook URL */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">
                    Webhook URL
                  </label>
                  <input
                    type="url"
                    value={onboardWebhookUrl}
                    onChange={(e) => setOnboardWebhookUrl(e.target.value)}
                    placeholder="https://api.domain.com/v1/leads/onboard"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono bg-slate-50/50 text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none transition"
                  />
                </div>

                {/* API Key */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">
                    API Key <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="password"
                    value={onboardApiKey}
                    onChange={(e) => setOnboardApiKey(e.target.value)}
                    placeholder="Bearer token or secret key"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono bg-slate-50/50 text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none transition"
                  />
                </div>
              </div>

              {/* Deed Request URL (optional) */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Deed Request URL <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="url"
                  value={deedRequestUrl}
                  onChange={(e) => setDeedRequestUrl(e.target.value)}
                  placeholder="Blank = same Webhook URL (event: lead.deed_requested)"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono bg-slate-50/50 text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none transition"
                />
                <p className="text-[11px] text-slate-400">
                  The Deed Request button on Onboarded Leads sends here with the same API Key.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <span className="text-[11px] text-slate-400">
                  Sends: name, phone, status, owner &amp; call remarks in JSON payload; deed requests add who asked and a note
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={savingWebhook}
                  disabled={savingWebhook}
                >
                  Save API Settings
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* ── Business Hours & System Parameters Section ──────────────────── */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-green-700" />
                Operational System Configuration
              </CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Time slots, business timezone, and lead status definitions
              </p>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <p className="font-semibold text-slate-900">Reporting Time Slots</p>
                <div className="space-y-1 text-slate-600">
                  <div className="flex justify-between py-1 border-b border-slate-200">
                    <span>Morning Slot</span>
                    <span className="font-mono font-medium">10:00 AM – 02:00 PM</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200">
                    <span>Afternoon Slot</span>
                    <span className="font-mono font-medium">02:00 PM – 05:00 PM</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span>Evening Slot</span>
                    <span className="font-mono font-medium">05:00 PM onward</span>
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <p className="font-semibold text-slate-900">Business Timezone & Currency</p>
                <div className="space-y-1 text-slate-600">
                  <div className="flex justify-between py-1 border-b border-slate-200">
                    <span>Operating Timezone</span>
                    <span className="font-mono font-medium">Asia/Dhaka (UTC+6)</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200">
                    <span>Standard Currency</span>
                    <span className="font-mono font-medium">BDT (৳)</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span>Report Lock Status</span>
                    <span className="font-medium text-emerald-700">Enforced on Submit</span>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

      </div>
    </DashboardLayout>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500">
          Loading Settings & Targets...
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
