# 🌅 Sunset Group BD — Daily Call Activity & Executive Collection Dashboard
## Master Project Context & Architectural Specification

> **Notice for Developers**: This document contains the full architectural, business, database, and operational context for the Sunset Dashboard application. Read this thoroughly before implementing features or modifying existing workflows.
>
> **Last synced with code**: commit `8a17b91` (2026-12-11).

---

## 1. Project Overview & Business Domain

* **Company**: Sunset Group BD (Leading Real Estate, Land & Property Development in Bangladesh).
* **Domain**: Real estate sales pipeline management, lead-wise calling workflow, daily telemarketing call sheets, lead qualification tracking, lead sharing/transfer/onboarding, Somikoron CRM integration, outdoor site visits, fair duty & indoor client meetings (live timers), financial cash collections, promised future commitments with reschedule tracking, employee KPI quotas with call-target reduction, monthly milestone reviews, executive collection sheets, dynamic multi-tier organizational hierarchy, notice board, and print vouchers.
* **Repository**: Single monorepo containing `backend/` and `frontend/`.
  * Remote: `https://github.com/sunsetgroupbd/sunsetcallactivity.git` (Branch: `main`)
* **Timezone Standard**: All operations, date offsets, today checks, target calculations, time-slot detection, and cutoffs strictly use **Dhaka Time (`Asia/Dhaka`, UTC+6)**.

---

## 2. Technology Stack & Deployment Architecture

```mermaid
graph TD
    subgraph Client_Side ["Client / Frontend (Next.js PWA)"]
        NextJS["Next.js 16 (App Router + Turbopack)<br/>React 19, Tailwind CSS v4 + Lucide Icons"]
        PWA["PWA Service Worker (`/sw.js`)<br/>Web Manifest (`/manifest.json`)<br/>Standalone Mode (Android & iOS)"]
        AuthContext["AuthContext (JWT in local/sessionStorage<br/>+ HttpOnly refresh cookie)"]
        PwaContext["PwaProvider & Install Prompt"]
    end

    subgraph Server_Side ["Server / Backend (Linux VPS)"]
        FastAPI["FastAPI (Python 3.10+ / REST API)<br/>Port: 8000 via Docker"]
        EnsureCols["Auto-Migration Engine<br/>(`ensure_columns.py`)"]
        RepoLayer["Async Repository Layer<br/>(SQLAlchemy 2.0 Async)"]
        CrmSvc["CrmService<br/>(background full-sync & phone-index jobs)"]
    end

    subgraph Data_Storage ["Data Layer"]
        Postgres[("PostgreSQL 16 Alpine<br/>(Docker: `sunset_postgres`)")]
        Uploads[("Volume: `uploads_data`<br/>(`/app/uploads/notices`)")]
    end

    subgraph External ["External Systems"]
        Somikoron["Somikoron CRM<br/>(sunset.somikoronitltd.com)"]
        Webhook["Lead Onboard Webhook<br/>(configurable URL)"]
    end

    NextJS --> PWA
    NextJS --> AuthContext
    NextJS --> PwaContext
    NextJS -->|HTTPS REST API| FastAPI
    FastAPI --> EnsureCols
    FastAPI --> RepoLayer
    FastAPI --> CrmSvc
    RepoLayer --> Postgres
    FastAPI --> Uploads
    CrmSvc -->|session login + scrape `lead_data`| Somikoron
    FastAPI -->|POST lead.onboarded| Webhook
```

* **Frontend (`/frontend`)**:
  * **Framework**: Next.js 16 (App Router, Turbopack, React 19). Only runtime deps: `next`, `react`, `react-dom`, `lucide-react`.
  * **PWA**: Full Progressive Web App with standalone full-screen support, Web Manifest (`manifest.json` & `manifest.ts`), native Service Worker (`sw.js`), 192/512px & maskable icons, and custom iOS/Android installation prompts.
  * **Language & Styling**: TypeScript (Strict Mode), Tailwind CSS v4, Lucide React icons, Google Poppins font.
  * **API Client**: `lib/api.ts` — centralized client; access token stored as `sunset_access_token` (sessionStorage + localStorage, synced across tabs); transparent 401 → `/auth/refresh` queue (single in-flight refresh) using the HttpOnly refresh cookie.
  * **Hosting**: Deployed on **Vercel** with auto-deploys from GitHub `main`.
  * **Key Environment Variable**: `NEXT_PUBLIC_API_BASE_URL` (e.g. `https://callapi.sunsetgroupbd.com/api/v1` in production or `http://127.0.0.1:8000/api/v1` locally).
* **Backend (`/backend`)**:
  * **Framework**: Python 3.10+ / FastAPI (REST API under `/api/v1`).
  * **Database**: PostgreSQL 16 Alpine via `asyncpg` on VPS (SQLite with `aiosqlite` for local dev/testing).
  * **ORM & Migrations**: SQLAlchemy 2.0 (Async) + self-healing schema upgrades on startup via `app.db.ensure_columns.ensure_schema_updates`. The `alembic/` folder exists but is **not used** — add new columns/tables to `ensure_columns.py`.
  * **Containerization**:
    * `sunset_backend` container on port `8000` (backend `app/` directory is bind-mounted for instant code updates).
    * `sunset_postgres` container on port `5432`.
    * Volumes: `postgres_data` (persistence) and `uploads_data` (`/app/uploads/notices`).
  * **Key `.env` settings** (`app/core/config.py`): `DATABASE_URL`, `SECRET_KEY` (**must** be overridden in production — default is a placeholder), `ACCESS_TOKEN_EXPIRE_MINUTES` (30), `REFRESH_TOKEN_EXPIRE_DAYS` (7), `ALLOWED_ORIGINS`, `COOKIE_SECURE`, `COOKIE_SAMESITE`, and CRM settings `CRM_BASE_URL`, `CRM_LOGIN_URL`, `CRM_LEADS_URL`, `CRM_USERNAME`, `CRM_PASSWORD`, `CRM_USERNAME_FIELD`, `CRM_PASSWORD_FIELD`, `CRM_AUTH_TOKEN`. `CrmService` re-reads `backend/.env` on every request so CRM credential changes apply without restart.

---

## 3. Organizational Structure & Role Hierarchy

The company operates under a strict **4-tier organizational hierarchy**:

```mermaid
graph TD
    GL["1. Group (GL / Director)<br/>(e.g., Gazi Sir Group, Hasib Sir Group)"]
    CO["2. Coordinator (C.O.)<br/>(Reports to GL Director)"]
    TL["3. Team Leader (T.L.)<br/>(Reports to C.O. or GL Director)"]
    EXEC["4. Calling Executives (Staff)<br/>(Reports to T.L., C.O., or Group)"]

    GL --> CO
    GL -.->|Direct if no C.O.| TL
    CO --> TL
    TL --> EXEC
    CO -.->|Direct if no T.L.| EXEC
    GL -.->|Direct if unassigned to T.L./C.O.| EXEC
```

### Role Definitions (`UserRole` Enum):
1. **`admin` / `sub_admin`**: Full administrative access. System configuration, employee creation, ID modification, password management, company-wide KPI benchmarking, CRM, lead transfer, and all admin-only reports. Excluded from calling sheets and daily reports.
   * **Delete is admin-only**: a `sub_admin` can do everything an admin does except delete (employees, teams, leads, other people's notices, reports, sales entries, meetings, settings, app data). Sub admins may still delete their **own** notices, daily **targets**, and reset milestone checkpoints (an undo). Backend: `require_delete_admin` / `forbid_sub_admin_delete` in `core/permissions.py` (403 "Only the administrator can delete."). Frontend: `useAuth().canDelete` hides the delete buttons. Executives still delete their own entries in an open (draft) day.
2. **`co` (Coordinator / C.O.)**: Mid-level operational head within a Group (GL). Manages multiple Team Leaders (T.L.) and Executives. Reports directly to the Group Director.
3. **`tl` (Team Leader / T.L.)**: Frontline team leader. Manages a squad of Calling Executives. Reports to a Coordinator (C.O.) or directly to the Group Director.
4. **`employee` (Sales Executive / Caller)**: Daily dialer and client contact owner. Executes call activity across time slots, attends client visits/meetings, and logs collections & commitments.

> ⚠️ **Actual permission model**: In the current code, `co` and `tl` are **organizational labels only** — they are used for hierarchy grouping (`/teams`, Executive Collection Sheet, lead-sharing scope) but do **not** grant team-scoped data access. Report, call, meeting and sales services allow cross-employee access only for `ADMIN`/`SUB_ADMIN` (see `report_service.py`, `call_service.py`). `require_report_access()` in `core/permissions.py` additionally admits `TL` (unscoped), but the service-level checks override it. Anyone implementing "supervisor sees own team" must add explicit team scoping.
>
> `RobustUserRoleEnum` (in `models/user.py`) accepts any case variant of role names (`TL`, `tl`, `Tl`) when reading from DB/CSV.

### Organizational Hierarchy Management (`/teams`):
* **Dedicated Management Page**: Dedicated `/teams` route providing a visual, collapsible hierarchy tree for each Group (GL).
* **1-Click Hierarchy Actions**:
  * **Add C.O.** / **Add T.L.**: Promote existing staff (searchable PC & mobile staff picker) or create new accounts.
  * **Add Executives**: Multi-select checklist with live search, unassigned toggle, and formatted ID badges.
  * **Move / Reassign**: Single modal to change role, target group, and supervisor in one step.
  * **Unassign**: 1-click detachment of staff from teams or supervisors.
* **Dual-Layer Persistence**: Calls both `api.teams.bulkAssign` and `api.employees.update` (`team_id`, `reporting_manager_id`, `role`) to guarantee consistent state across SQLite and PostgreSQL databases.
* **Group is optional**: a T.L. or C.O. with no group (`team_id` null) plus the people reporting to them is an **Independent Team** — shown in its own section on `/teams` and as the "Independent Teams (no group)" block in the Executive Collection report. Only no-group staff with no no-group manager are "Unassigned". Inside a group, T.L.s/executives with no C.O. appear under "Under {group} directly (no C.O.)".
* **Hierarchy Import / Export** (`services/hierarchy_io.py`, card at the top of `/teams`): CSV columns `Group, Director, Role, Employee ID, Username, Name, Phone, Reports To` (Employee ID is written on export for reference and ignored on import). Existing staff only, matched by `Username` (unknown username = error; no account creation). Blank Group = no group; an unknown Group name is created. Role blank keeps the current role. Reports To is a username. Rules: C.O. has no manager, T.L. reports to a C.O., Executive to a T.L./C.O., same group, no loops. A missing column keeps that field; people not in the file are untouched. Import first returns a preview (`apply=false`); it saves only with `apply=true` and zero errors.
* **One place for teams**: the old "Manage Teams" popup on `/employees` was removed. Its "Team Hierarchy" button and "Manage teams" link open `/teams`; the "Assign Team" badge opens `/teams?move=<id>` (the Move modal for that person). The Add/Edit Employee form keeps its Group / Role / Supervisor fields.
* **Seeding**: Default teams are seeded once; duplicate seeding on restart is prevented and renamed teams are auto-cleaned.

---

## 4. Core Business Logic & Financial Integrity

### A. Strict Financial Segregation (Never Combine Cash & Commitments)
* **Actual Collections (Money Physically Received Today)**:
  * `new_sales_collection` (Down payment / Booking received)
  * `tb_collection` (Token-to-Booking received)
  * `emi_collection` (Installment received)
  * `other_collection`
* **Commitments (Future Promises — Strictly Segregated from Cash)**:
  * `new_sales_commit_payment_1..3`
  * `tb_commit_payment_1..3`
  * `emi_commit_payment_1..3`
* **Precision**: All monetary values use `NUMERIC(15, 2)` (BDT) in PostgreSQL and Python `Decimal` in backend services. Floating-point arithmetic is strictly prohibited for currency.
* **Transaction details**: payment method (Cash, Cheque, bKash, Nagad, Rocket, Bank Transfer, POS/Card), multiple joint customers per entry (Customer 1, + Customer 2 …), customer phone, unique customer ID (`CX-1001` style) with a Customer Details ledger modal.
* **Currency UI**: Taka (৳) `TakaIcon` and Lucide `Banknote` — never dollar icons.

### B. Daily Call Activity & Lead Transition Rules (`/calls`)

`/calls` has three workflow tabs: **Calling** (lead-wise dialing workflow), **Call Sheet** (daily spreadsheet), and **Onboarded**.

#### 1. Time Slot Dialing:
* Daily calls are tracked in 3 standard time slots (DB columns on `call_activity_entries` and `meeting_activity_entries`):
  * **Slot 1**: shown as "10 AM – 2 PM" (`slot_10am_1pm`; everything before 2 PM)
  * **Slot 2**: shown as "2 PM – 5 PM" (`slot_2pm_5pm`)
  * **Slot 3**: shown as "5 PM onward" (`slot_5pm_6pm`; everything from 5 PM)
  * The DB column names keep the old 1 PM / 6 PM names; only the labels changed, to match the mapping below (calls and meetings use the same rule).
* `Total Dialed` (`total_dialed`) = $\text{Slot 1} + \text{Slot 2} + \text{Slot 3}$.
* **Auto-slot mapping** (lead-wise workflow, Dhaka hour): `10 ≤ h < 14` → Slot 1, `14 ≤ h < 17` → Slot 2, `17 ≤ h ≤ 19` → Slot 3; before 10 AM → Slot 1; after 7 PM → Slot 3.

#### 2. Auto-Calculated "Not Reached" (NR) Metric:
$$\text{Not Reached (NR)} = \max(0, \text{Total Dialed} - \text{Total Connected})$$
* **Why NR is Separated**: When an employee dials 7 calls from High Potential (HP) leads and 4 are connected, the 3 unanswered calls ($7 - 4 = 3$) were simply busy or unanswered. They **remain in the original HP pool** for future attempts.
* **No Double Counting**: Calling executives only distribute *connected* calls into qualification outcomes (`HP`, `P`, `FUB`, `NI`). Unreached calls stay untouched in the starting lead inventory. NI counts as connected.
* **Display**: Surfaced in the desktop spreadsheet column, summary KPI cards, mobile card headers (`NR: X`), and report submit confirmation modals.

#### 3. Lead Qualification & Carry-Forward Math:
* Call-sheet lead categories (`lead_category`): `high_potential`, `potential`, `follow_up`, `facebook`, `fair_leads`, `new_cold_leads`, `reference`, `personal`, `other_not_reached`.
* Outcome columns: `lead_status_hp`, `lead_status_p`, `lead_status_fub`, `lead_status_ni`; starting inventory column: `till_today_status`.
* `Updated Total` = $\text{Starting Leads} - \text{Moved Out} + \text{Moved In}$.
* Categorized leads roll over as the starting inventory (`prev_till_today`) for the next day's report via `GET /reports/{id}/calls/carry-forward`.
* **Live inventory sync**: `sync_live_lead_counts_to_report()` (`call_service.py`) overwrites `till_today_status` (Total Leads) on **draft** reports from the executive's active, non-onboarded leads (owned or delegated) in the `leads` table.

#### 4. WhatsApp Tracking:
* WhatsApp dial button on lead cards and a daily **"Package text shared today"** counter stored in `daily_activity_reports.whatsapp_package_text_count` (sent with the calls upsert payload).

#### 5. Auto-Save:
* Calls and meetings pages auto-save with debounce and a live status indicator.

### C. Lead-Wise Calling Workflow (`leads` table, `/leads-workflow` API)
Individual leads owned by an executive, replacing pure manual tallying.

* **Sources** (`leads.source`): `fb_lead`, `fair_lead`, `cold_lead`, `reference`, `personal`. Mapped to call-sheet categories: fb→`facebook`, fair→`fair_leads`, cold→`new_cold_leads`, ref→`reference`, personal→`personal`, else→`other_not_reached`.
* **Statuses** (`leads.status`): `hp`, `p`, `fup`, `ni`, `nr`.
* **Lead Stage Update** (`POST /leads-workflow/{id}/call-outcome`):
  * Allowed for the owner, the delegate, or admin/sub-admin.
  * **Remarks are mandatory** for HP / P / FUP / NI; only NR may be saved without remarks (422 otherwise).
  * Writes a `lead_call_logs` row (from/to status, duration, notes) and increments `total_calls_count`, `last_called_at`.
  * **NR preserves stage**: an NR call on an `hp`/`p`/`fup` lead keeps the existing status.
  * **Automatic reporting bridge**: `_auto_update_daily_call_report()` finds/creates the caller's draft report for today, increments the correct slot, `total_dialed`, `total_connected` (if not NR), and the matching outcome column, then re-syncs live lead counts.
  * Historical remarks modal shows the call log per lead.
* **Lead Sharing / Absence Coverage** ("Share Lead", "Shared with Me", "Take Back"): `delegated_to_id`, `delegated_at`, `delegation_notes`. Single and bulk delegate/revoke. Non-admins can only share with colleagues in their own group/team (same team, same manager, direct manager, or subordinates) — `GET /leads-workflow/shareable-colleagues`.
* **Permanent Lead Transfer (Admin/Sub-Admin only)**: for resignation/job-switch handovers. `GET /transfer-preview` → `POST /transfer` with optional filters (`lead_ids`, `statuses`, `sources`, `reason`). Every moved lead is audited in `lead_transfer_logs`; `GET /transfer-history`.
* **Delete**: Admin can permanently delete a lead (confirmation modal).
* **Lead Onboarding** (`POST /leads-workflow/{id}/onboard`):
  * Marks `is_onboarded = true`, `onboarded_at`, `onboarded_by_id`; onboarded leads drop out of the live calling inventory.
  * Dispatches an outbound webhook (`event: "lead.onboarded"`) containing lead data, owner, onboarder, and the last 10 call remarks. Headers: `Authorization: Bearer <key>` and `X-API-Key: <key>`. Timeout 10s. Response stored in `onboard_response`.
  * Config in `app_settings` namespace `integrations`: `onboard_webhook_url`, `onboard_api_key` (editable in `/settings`). If no URL is set, the lead is saved locally only.
  * Retry: `POST /{id}/resend-onboard` (single) and `POST /onboarded/resend-all` (bulk resend failures).
  * **Deed Request** (booking done): button per customer on the Onboarded Leads list (`components/leads/deed-request-button.tsx`, used by `/onboarded-leads` and the Call page's Onboarded tab; optional note, no popup). `POST /{id}/deed-request` (owner, cover, onboarder or admin; lead must be onboarded) POSTs `{"event": "lead.deed_requested", "timestamp", "lead": {same as onboarding}, "deed_request": {requested_at, requested_by, note}}` to `integrations.deed_request_url`, or the onboarding Webhook URL when blank, with the same `onboard_api_key` (Bearer + X-API-Key). Kept on the lead (`deed_requested_at`, `deed_requested_by_id`, `deed_request_note`, `deed_request_response`); sent once, a failed send (no URL, portal error) can be sent again. Tests: `backend/tests/test_deed_request.py`.
  * Listed at `/onboarded-leads` and the "Onboarded" tab on `/calls`.
* **Fair Leads (bulk numbers)**: at a fair the executive taps **Fair Leads** (next to New Lead on `/calls`; for admin / sub admin only when an executive is chosen) and types only phone numbers (`+ Add number`, Enter adds the next row, pasting many lines fills many rows). Flow in `components/leads/fair-leads-sheet.tsx` (full screen on phones):
  * Pick the fair (active fairs that have not ended) or **"Fair not in list"** (saved with `leads.fair_id = NULL`, set later).
  * Numbers are cleaned to `01XXXXXXXXX` (`normalize_bd_mobile`: `+880`, `880`, spaces and dashes accepted; must match `^01[3-9]\d{8}$`). `POST /fairs/leads/check` sorts them into new / invalid / typed twice / **already a lead** (any executive, matched on the last 10 digits; shown with the owner's name). Already-existing numbers are skipped, never duplicated.
  * `POST /fairs/leads` saves the new ones as `source = fair_lead`, `status = fup`, empty `name`, owned by the executive, then syncs today's call sheet lead counts.
  * Next screen: name + stage (HP / P / FUP / NI / NR) per lead, `PUT /fairs/leads/details`; "Later" skips it. The sheet's start screen shows "N leads need a name" and "N leads without a fair" (`GET /fairs/leads?which=no_name|no_fair`), the latter with `PUT /fairs/leads/fair` to set the fair.
  * Call page rows show "Name pending" for empty names and a fair chip (fair name or "No fair").
* **Fairs (admin)**: a **Fairs** card on `/settings` (`components/settings/fairs-section.tsx`, admin and sub admin; the old `/fairs` URL redirects to `/settings#fairs`): create / edit fair (name, from–to dates, place, show to executives); delete is admin only (its leads stay, with no fair). Each fair card shows leads, executives, name pending and HP / P / FUP / NI / NR / Onboarded; a banner counts fair leads with no fair. Table `fairs`; `leads.fair_id` (FK, SET NULL) added by `ensure_columns`. Tests: `backend/tests/test_fair_leads.py`.
  * **Fairs from the Sunset CRM**: fairs are made as **Campaigns** in the CRM (`GET /api/v1/crm/config/campaigns`, same token as New Assignment). Every CRM sync (`crm_assignment_service.save_fairs`, before the leads) copies them into `fairs` with `crm_id` (unique) and `description` (why the fair is held): name, from–to dates and description follow the CRM; no dates in the CRM → the day it was made there; a campaign tied to a non-fair source (e.g. Facebook) is skipped. Removed or turned off in the CRM → hidden here (leads keep it); one no longer in the CRM list also gets `fairs.crm_removed_at` (cleared if it comes back). Settings shows a **CRM** chip (**Deleted in CRM** once removed) and the description; a CRM fair can only be shown / hidden here (name / dates edit → 400 "change it in the CRM"); delete is allowed only when `crm_removed_at` is set and no lead has that `fair_id` (else 400, it stays hidden); an admin's Hide is kept by later syncs. A New Assignment lead with a `campaign_id` gets that fair (`leads.fair_id`), so the Call page shows the fair chip on it (any lead with a fair, not only Fair Lead). A fairs error does not stop the lead sync (`fairs_error` in the sync result). Admin-made fairs work as before.
* **Lead Exchange** (`services/lead_exchange_service.py`, runs every `LEAD_EXCHANGE_MINUTES` = 5 in the app lifespan; admin **Run now**): only **New Assignment** leads. The holder has **14 clock hours** from getting the lead (`leads.exchange_assigned_at`) to dial it; any dial counts, NR too (`last_called_at >= exchange_assigned_at`). Not dialed → the lead moves to the best performer in the holder's **team** (`kind = team`); from **7 days** after it first arrived (`exchange_first_at`) → anyone in the company (`company`). After that first move each new holder gets **24 hours** (`exchange_count > 0`; `dial_time_up()` in the service, also used by the reminder and the chip). Candidates: active employee / TL / CO, not the holder, not already holding 25 undialed New Assignment leads; people who had the lead are skipped while someone new is left (team first, then company), otherwise the best performer gets another go. Performance (`_scores`, last 30 days, the same on Android and iPhone; "connected" is not used because it is only what the employee picked) = 40% HP/P rate (HP / P results ÷ dials) + 30% meetings done with a lead (indoor / outdoor / client site) + 20% leads onboarded + 10% activity (dials ÷ daily dial target × working days, at most 100%; no target → 150 a day). HP/P rate, meetings and onboards are divided by the best among people with 50+ dials; under 50 dials → the team's average score (else the company's). Dials = lead call logs, not counting `[Lead Handover]` lines; ties → fewer undialed New Assignment leads. History in `lead_exchanges` (lead, from, to, kind, by, time); `leads.exchange_count`. After an exchange the CRM sync no longer moves the lead back to the CRM's SR. An admin transfer of a New Assignment lead restarts the 14 hours. Leads made before the feature start their clock on the first run (already-dialed ones count as dialed). Call page chips (`components/leads/exchange-chips.tsx`): **"Nh left"** (red under 4 h), **Exchanged ×n**, **Junk**. Reminders (`type = lead_exchange`): leads received, leads moved away, and under 4 hours left.
* **Sales & Collection page** (`app/sales/page.tsx`, parts in `components/sales/`; no popups): tabs **New Sale / TB** (customers not onboarded), **EMI** (onboarded), **Promises** (the commitment pipeline, date moves shown in place) and **Day's Entries** (one card per customer, edit / delete in place). On the customer tabs the meeting `CustomerPicker` (with a `select` button) sits on the left and the entry form on the right (phones: the form takes the list's place); a customer not in the system is typed in. The form saves through `POST /sales-collections/quick` (received + up to 3 promises per kind, each with a date and an optional sure %) and shows the customer's latest payments (`GET /sales-collections/lead/{id}`). Entries keep `sales_collection_entries.lead_id` and go into the report of the chosen date (made if missing); executives up to 7 days back, admins any past day, no future dates; a submitted report stays closed to the executive. A New Sale for a lead not onboarded only **offers** to onboard (`suggest_onboard`, then the normal `POST /leads-workflow/{id}/onboard` on confirm); it never onboards on its own. Reminder links (`/sales?tab=pipeline&filter=…&edit_id=…`) open the Promises tab with that promise in edit. Tests: `backend/tests/test_sales_quick_entry.py`.
* **NI Exchange** (any category, same loop): **24 hours** after the holder marks a lead NI (`leads.ni_marked_at`, set by the NI call log; an NR dial after it keeps the clock, any other stage, onboarding or junk stops it), it goes to the best performer in the holder's **team** who has not had it and has not marked it NI (`kind = ni`, up to 20 a person a day), as **FUP** with no clock. If the new holder marks it NI, 24 hours later it moves again. Nobody new left in the team → anyone in the company; nobody new anywhere → junk. Only NI marked after this rule counts: old NI leads stay put (the earlier `leads.ni_since` column is left unused).
* **Junk leads** (any category): NI from **5 different employees** (distinct `caller_id` on call logs with `to_status = ni`), or NI Exchange found nobody new → `leads.junk_at`. Given to **new joiners** (active sales staff whose `users.joining_date`, else the day they were added, is within 30 days) automatically, fewest-today first, up to 30 a day each (`kind = junk`), or by an admin to picked employees in Settings (`POST /lead-exchange/junk/assign`, `junk_admin`). A given junk lead becomes **FUP** with its new owner (`junk_given_at`) and is never junked again. Given junk leads keep their real source but show only in the Call page box **Reassigned Lead** (`source=reassigned` filter in `lead_repo.list_leads` = `junk_given_at` set; the other boxes leave them out; `get_summary_counts` has a `reassigned` bucket). They have no 14-hour dial rule (`exchange_assigned_at` cleared) and new leads cannot be added to that box. Employees form: optional **Joining Date** for Employee / TL / CO.
* **Settings → Lead Exchange** (`components/settings/lead-exchange-section.tsx`, admin and sub admin; `GET /lead-exchange/summary`, `POST /lead-exchange/run`): rules, tiles (waiting for dial, moved in team / company-wide / NI in 7 days), last run, latest 50 moves (junk ones left out). Shared bits in `components/leads/exchange-ui.tsx`.
* **Junk Leads page** (`/junk-leads`, sidebar for admin and sub admin; `app/junk-leads/page.tsx`): junk rule, tiles (junk waiting, junk given in 7 days, new joiners), give junk by hand (`POST /lead-exchange/junk/assign`), new joiners with junk received, junk leads waiting (`GET /lead-exchange/junk`: oldest 200, last holder, dials, times moved, junk since) and the latest 50 given. Tests: `backend/tests/test_lead_exchange.py`.
* **CRM Meeting Feed** (the CRM reads meetings from us): `GET /api/v1/integrations/meetings` (`endpoints/meeting_feed.py`, `services/meeting_feed_service.py`). No login; the CRM sends an API key in `X-API-Key` (or `Authorization: Bearer`). A full admin makes / replaces / removes the key in Settings → **CRM Meeting Feed** (`components/settings/meeting-feed-section.tsx`; `GET /integrations/meeting-feed`, `POST` / `DELETE /integrations/meeting-feed/key`); the key (`smk_…`) is shown once, only its SHA-256 and last 4 characters are kept in `integration_secrets` (`meeting_feed_api_key`). Query: `date_from` / `date_to` (default last 30 days, max 366), `updated_since`, `employee_id`, `page`, `page_size` (≤ 500). Each item: `external_id` (meeting id), `job_id`, employee name / designation, date, `type` (indoor / outdoor / team / mg / fair; client_site → outdoor), title, fair name, `start_time` / `end_time` as HH:MM, duration, `status` (done / in_progress / cancelled), cancel reason, purpose, customer (`crm_lead_id`, `lead_code`, name, mobile, stage, category, onboarded) or null, clients / guests / extras, note, created / updated time. Deleted meetings just stop appearing, so the CRM should replace a date range when it reads it again. Tests: `backend/tests/test_meeting_feed.py`.
* **CRM Lead feeds** (same key, same query params, same `items` / `total` / `page` answer; `services/crm_lead_feed_service.py`, routes in `endpoints/meeting_feed.py`). Only leads with a `crm_lead_id` are sent; employees as `job_id`; dates are Dhaka days.
  * `GET /api/v1/integrations/lead-exchanges`: every move (`kind` team / company / ni / junk / junk_admin), `from_job_id`, `to_job_id`, `by_admin_job_id`, `at`. `employee_id` = from or to.
  * `GET /api/v1/integrations/junk-leads`: by `junk_at`; `status` waiting / given, `given_at`, `holder_job_id`, `stage`. `updated_since` matches junk or given time. `employee_id` = holder.
  * `GET /api/v1/integrations/lead-dials`: dials on every CRM lead, also after its first call moved it to FB / Fair / … (not `[Lead Handover]` lines), `job_id`, `at`, `result` (to status), `duration_sec`. `employee_id` = caller.
  * Tests: `backend/tests/test_crm_lead_feed.py`.
* **New Assignment (Sunset CRM, crm.sunsetgroup.tech)**: the server pulls `GET /api/v1/crm/leads/new-assignment` (all pages, 200 per page) every `SUNSET_CRM_SYNC_MINUTES` (default 2; background task in `main.py` lifespan, only when the CRM login is set) — `services/crm_assignment_service.py`. Connection: a full admin pastes the CRM bearer token (a no-expiry token from the CRM) in Settings → CRM New Assignment; `PUT /crm-assignments/token` checks it with the CRM first, saves it in table `integration_secrets` (not `app_settings`, which `GET /settings` shows to every user) and syncs once; the token is never returned. Other ways, used only when no token is saved: `.env` `SUNSET_CRM_JOB_ID` / `SUNSET_CRM_PASSWORD` (server logs in with `POST /api/v1/auth/login`, re-logs before the 30-min login token expires) or `SUNSET_CRM_TOKEN`.
  * Match: the CRM lead's `assigned_sr_job_id` = the employee's Employee ID here (`users.id`). CR fields are ignored. No active employee with that ID → not saved, listed as unmatched in Settings, retried next sync.
  * Saved as `source = new_assignment`, `status = new`, `lead_date` = day it arrived, with `crm_lead_id` (unique, no duplicates), `crm_lead_code`, `crm_source`, `crm_project`, `crm_area`. Same `crm_lead_id` again → details updated, an empty name filled; if still `new` and the CRM changed the SR, the lead moves to the new SR.
  * Call page: first category tab **New Assignment** (opens by itself once when there are uncalled ones) with a **New** stage chip; the card shows project, area, CRM source and lead code. After the first connected call (HP / P / FUP / NI) the lead leaves New Assignment for its own category, from the CRM source (`crm_source_to_lead_source` in `lead_service.py`): Facebook / FB / Meta → FB Lead, Fair → Fair Lead, Ref → Reference, Personal → Personal, anything else → Cold Lead; the CRM chips stay on the card. NR keeps it New in New Assignment. `new` is not accepted as a call result. Not offered in the New Lead form.
  * **Check new leads** button in the New Assignment tab (everyone): `POST /crm-assignments/refresh` pulls from the CRM unless a successful sync ran in the last 60 s (`MIN_GAP_SECONDS`; the automatic sync uses the same gap), so the CRM is read at most once a minute however many press it; the toast says how many new leads came. Employees get only ok / error, not counts or the unmatched list. Admin Sync now always reads the CRM.
  * Daily report: call category / row `new_assignment` ("New Assignment") in the call sheet, voucher and CSV. A call is counted under the category the lead was in when dialed (so the first call of a new lead is in New Assignment); the lead's Total Leads count then moves to its new category.
  * Settings → **CRM New Assignment** card (`components/settings/crm-sync-section.tsx`, admin and sub admin): token paste box / Change token / Disconnect (full admin), connected or not, last sync (in CRM / new / updated / unmatched), unmatched list, **Sync now** (`GET /crm-assignments/status`, `POST /crm-assignments/sync`). Last result is kept in memory (single uvicorn worker), so it resets on restart.
  * Not done yet: sending call results back to the CRM (`POST /crm/leads/{id}/stage`, `/follow-ups` exist in the CRM). Tests: `backend/tests/test_crm_assignments.py`.

### D. Meeting, Visit & Fair Duty Tracking (`/meetings`, `outdoor_visit_logs`)
* **Page layout** (same tab style as `/calls`), mobile-first, no typing beyond search:
  * **Customers**: the executive's not-onboarded leads in stage HP / P / FUP only (NI / NR are not listed), with category pills FB · Fair · Cold · Reference · Personal · New Assignment (`new_assignment` is empty until the CRM sends it) and stage chips with counts. Each customer has **Indoor** and **Outdoor** buttons.
  * **Onboarded Customers**: onboarded leads; the meeting asks a **purpose**: `emi`, `tb` (token to booking) or `new_share`.
  * **Purpose rules** (`_purpose_for`): indoor + onboarded → `emi` / `tb` / `new_share` (optional); outdoor + onboarded → `visit` (default) or `payment_collection`; outdoor + not onboarded → always `visit`; indoor + not onboarded and meetings without a customer → none. Changing the type resets a purpose that no longer fits.
  * **Team · MG · Fair**: meetings without a customer.
  * **Daily Sheet**: the slot table (Till Today, 10–1, 2–5, 5–6).
  * Above the first three tabs: the day's meetings in time order; tap one to edit or delete it.
* **Meeting sheet**: type, date, start and end time from 15-minute dropdowns (default: now in Dhaka), purpose (onboarded), **Clients** / **Guests** steppers (indoor), and under "More options" **Extra clients** / **Extra guests** (indoor) and the customer's **stage after the meeting** (HP/P/FUP/NI/NR; changes `leads.status` but is not logged as a call). No approval step, no live timer.
* **Anytime editable**: `PUT /outdoor-logs/{id}` changes any field (only the fields sent); moving the date moves it to that day's report. Executives cannot change a submitted day; admin / sub admin can.
* **Cancel**: the executive can cancel a meeting (reason: client did not come / client cancelled / rescheduled / other) with `PUT /outdoor-logs/{id}` `{"status": "cancelled", "cancel_reason": …}`. It stays on the day's list marked Cancelled, but is left out of the report slots, the call-target reduction (`DashboardService`) and the customer's "last met" date. `{"status": "completed"}` restores it. Delete is only for entries made by mistake.
* **Customers API**: `GET /meetings/customers?onboarded=&source=&status=&search=&employee_id=` returns up to 300 customers (with `last_meeting_date`) and per-category stage counts that ignore the filters.
* Columns on `outdoor_visit_logs`: `lead_id` (FK leads, SET NULL), `purpose`, `client_count`, `guest_count`, `extra_client_count`, `extra_guest_count` (indoor only), plus the older `old_client_count` / `new_client_count`. All added on startup by `ensure_columns.py`.
* `visit_type` values: `client_site`, `fair`, `outdoor`, `indoor`, `team`, `mg`. Times are strings (`"11:00 AM"`); `duration_minutes` = end − start (end must be after start).
* **Report rows**: outdoor / client-site meetings → `outdoor_visit_count` + `outdoor_time_minutes`; indoor → `indoor_cx_count` + `indoor_cx_time_minutes`; team → `team_meeting_time_minutes`; MG → `mg_time_minutes`; **fair duty → its own `fair_time_minutes` row** (it used to be counted as an outdoor visit). The call-target credit still reads fair duty from the logs.
* **Report sync**: after every create / edit / delete, `_sync_meeting_activity_totals` recalculates the day's `meeting_activity_entries` slots from the logs (by start time), so shortening or moving a meeting lowers the report too. "Till Today" values are kept. Manual slot edits on the Daily Sheet are overwritten the next time a meeting of that day changes.
* The older live endpoints (`POST /meetings/start`, `/meetings/end`, `/fair/*`) still work; the page no longer uses them. A log left `in_progress` shows "No end time" and is completed by setting an end time.

* **Meeting Report** (`/reports/meetings`, admin and sub admin; `GET /meetings/report?date_from&date_to[&employee_id]`, max 92 days): totals and one row per executive (meetings, indoor / outdoor / team / MG / fair, minutes, distinct customers met, new-customer vs onboarded meetings, EMI / TB / New Share, outdoor Visit / Payment Collection, clients and guests including extras, cancelled), then a meeting-by-meeting list (latest 3,000) with type / cancelled filters. Layout: an Executive filter (searchable, `employee_id` sent to the API) next to the dates; overview tiles (total meetings, time, customers met, cancelled); a separate **Indoor** box (count + time, clients, guests, new vs onboarded customer, EMI / TB / New Share, cancelled) and **Outdoor** box (count + time, Visit, Payment Collection, new vs onboarded, cancelled); then Team / MG / Fair as three separate tiles with their time. The totals carry per-type fields (`indoor_minutes`, `outdoor_minutes`, `team_minutes`, `mg_minutes`, `fair_minutes`, `indoor_new`, `indoor_onboarded`, `outdoor_new`, `outdoor_onboarded`, `indoor_cancelled`, `outdoor_cancelled`). The By-executive table groups columns under Indoor / Outdoor / Team · MG · Fair and hides when one executive is chosen; tapping a row chooses that executive. Both export to CSV. Linked from the sidebar and a card on `/reports`.

### E. Call Target Reduction for Meetings / Visits / Fair Duty
Computed in `DashboardService` (report summary & KPIs). Configurable in `/settings` via `app_settings` namespace **`kpi_rules`**:

| Key | Default | Meaning |
|---|---|---|
| `indoor_cx_call_credit` | 30 | Calls deducted from daily dial target **per** indoor meeting |
| `outdoor_visit_call_credit` | 60 | Calls deducted **per** outdoor/client visit |
| `fair_duty_hourly_credit` | 33 | Calls deducted per hour of fair duty (time-wise) |
| `fair_duty_full_day_hours` | 5 | Hours at a fair to qualify as full-day duty |

* **Full-day fair duty** (duration ≥ `fair_duty_full_day_hours` **or** return time ≥ 4:30 PM): the entire daily dialed target is waived (adjusted target = 0).
* Otherwise: `reduction = outdoor_visits × outdoor_credit + indoor_meetings × indoor_credit + round(fair_hours × hourly_credit)`; fair visits are not double-counted as outdoor visits. `adjusted_dialed_target = max(0, dialed_target − reduction)`.
* Credit text is not shown in employee meeting UI.

### F. Targets & KPI
* `daily_targets` (per employee, or `employee_id = NULL` for company default) with `effective_from`. Newest target ID wins ties.
* Fields: `sales_target`, `tb_target`, `emi_target` (3 separate financial targets), `dialed_calls_target`, `connected_calls_target`, `outdoor_visit_target`, `meeting_hours_target`. Defaults: 200 dialed, 100 connected, 500k monthly sales.
* **Setting targets (Settings)**: two separate cards, **Call Targets** (dialed, connected) and **Sales Targets** (New Sales, TB, EMI; daily or monthly input), both in `components/settings/targets-section.tsx`. Meeting-minutes and outdoor-visit targets are no longer set in the UI (old values stay in the DB and still work). A new target is for **All employees** (the default row) or **Pick employees** (`target-scope-picker.tsx`: one or many, search name / ID / team / role, select a whole team, select all shown). Both save via `POST /targets/bulk` with `kind: "call" | "sales"` and `employee_ids` (null = the default row): only that kind's fields are written, in one transaction, and a row that already starts that same date is updated, not duplicated, so the other kind on it is kept. Edit and delete take `?kind=` too (`PUT` / `DELETE /targets/{id}?kind=`): delete clears only that kind and removes the row when nothing is left; editing the date of a row that also holds the other kind moves only this kind.
* **Looking a target up** (`TargetsRepository.get_effective_target`): call fields (dialed, connected, outdoor, meeting) and sales fields (sales, TB, EMI) are found separately — for each group the employee's latest row on or before the date that sets any field of the group, else the latest default row that does. So an employee with their own sales target still gets the default call target. The merged result's `effective_from` is the sales row's date (used for carry-forward). The executive collection sheet only looks at rows that set a sales field.
* **Monthly targets with shortfall carry-forward**: unmet daily financial target rolls into the next day's target within the same month.
* Dashboard: Daily KPI target vs actual, team leaderboard with dynamic ranking/medals and category champions (admin), private personal targets (employees), Monthly Target Pace gauge, Cash vs Commitments trend chart (admin/sub-admin only, zoom + PNG download).

### G. Commitment Percentage & Probability Tracking (10% to 100%)
* Each commitment transaction carries an optional `commitment_percentage` integer (`10`, `20`, ..., `100`).
* **UI Representation**:
  * `10% – 40%`: Sky Blue badge (Initial inquiry / review stage).
  * `50% – 70%`: Amber badge (Moderate to high confidence).
  * `80% – 100%`: Emerald Green badge (Confirmed / high assurance).
* Stored in `sales_collection_entries.commitment_percentage` and surfaced in both Daily Transactions and the Future Commitments Pipeline.
* Commitments have `expected_payment_date`, `reschedule_count`, and a `reschedule_history` audit trail; notifications deep-link to the "Set Date" modal.

### H. 8-Digit Employee ID Scheme (`YYYY####`)
* Format: `YYYY` + 4-digit sequence (e.g. `20240119`, `20260001`, `20260005`).
* Auto-generated by `UserRepository.get_next_employee_id()` in `backend/app/repositories/user_repo.py` based on current Dhaka calendar year.
* **Universal UI Visibility**: Displayed beside employee names across all staff dropdowns, selection lists, supervisor selectors, and hierarchy modals using the helper `formatEmployeeId(id, created_at)`.
* Admin can edit an employee ID (duplicate detection). Updates cascade (`ON UPDATE CASCADE`) across **all** referencing foreign keys, including `daily_activity_reports`, `daily_targets`, `notices`, `leads`, `lead_call_logs`, `outdoor_visit_logs`, `milestone_checkpoints`, and `users.reporting_manager_id`.
* Staff comboboxes (Supervisor bar, Dashboard filter, Monthly Tracker) are searchable with **prefix-match priority**.

### I. Admin Report Isolation & Cleanup
* `ADMIN` and `SUB_ADMIN` accounts are excluded from calling activity logs, daily report lists and the Executive Collection Sheet.
* Visiting `/calls` as admin does not auto-create empty draft reports under the admin account when no employee is selected.
* Background startup script (`ensure_columns.py`) automatically cleans up orphaned legacy draft reports under admin accounts.
* **Supervisor Review Mode** (`components/supervisor-bar.tsx`): admins pick an employee on Calls/Meetings/Sales to view or unlock (`POST /reports/{id}/reopen`) their reports.

### J. Authentication & Sessions
* JWT access token (30 min) + refresh token (7 days, HttpOnly cookie). Access token accepted via `Authorization: Bearer` header or `access_token` cookie.
* **Session invalidation on password change**: `users.password_changed_at` (whole seconds, like the tokens' `iat`) is set when the user changes their own password (`POST /auth/change-password`), when an admin sets a new password (`PUT /employees/{id}` with `password`), and on bulk upload with password reset. Any access or refresh token whose `iat` predates it is rejected (401). Frontend: when a request gets 401 and the refresh also fails, `lib/api.ts` fires `SESSION_EXPIRED_EVENT`; `AuthProvider` then clears the user and sends a signed-in user to `/login` with a one-time notice (`LOGOUT_REASON_KEY` in sessionStorage), so other open devices leave on their next request. Tests: `backend/tests/test_password_sessions.py`.
* Self-service **Change Password** (`POST /auth/change-password`) on `/profile` for all roles; admins reset passwords from `/employees`.

### K. Notices & Reminders
* **Notice Board** (`/notices`): admin PDF direct publish, sub-admin text notices with approval workflow (`POST /notices/{id}/review`) and confidential review notes, corporate letterhead memo view, unread badge (pulsing dot) in sidebar + bell (`NoticeProvider` context).
* **Reminders** (`GET /reminders`): commitments due today / overdue / tomorrow, follow-ups, report-submission reminders, slot nudges, executive supervisory alerts for admin; shown in the notification bell drawer.

### L. Executive Wise Collection Sheet (`/reports/executive-collection`)
Mirrors the management Excel sheet. Layout: Group → C.O. group (C.O. as first row) → `C.O Total` → Group total → `Grand Total`. Logic in `executive_collection_service.py`; shared columns in `frontend/lib/executive-collection.ts` (page, print, CSV).

**Month-to-date sheet** (as of report date):
| Column | Formula / Source |
|---|---|
| Client, Share | `users.client_count`, `users.client_share_count` (Employees page) |
| Mgt Given Target | daily `sales_target` × 30, target in effect on the 1st of the month (else first target set during the month); employee-specific before company default |
| New Mgt Given Target | same, target in effect on the report date (differs only if revised mid-month) |
| New Sales | `new_sales_collection` + `tb_collection` (booking + token money) |
| Achieved | = New Sales month-to-date |
| Achievement % | Achieved ÷ Mgt Given Target |
| Dues | Mgt Given Target ÷ days-in-month × day − Achieved (negative = ahead of pace) |
| Token / Sold Share | distinct customers (phone, else name) with `tb_collection` / `new_sales_collection` this month |
| EMI / Total Collection | `emi_collection` / New Sales + EMI + `other_collection` |

**Expectation sheet** (`expect_from`..`expect_to`, default = 5-day block 1-5, 6-10, …, 26-end): Expected = commitment entries whose `expected_payment_date` is in the window; Achieved = actual collections reported in the window; Dues = Expected − Achieved.

### M. Monthly Milestone Review Sessions
* `milestone_checkpoints` table: admin-entered snapshots per month (`YYYY-MM`) at checkpoints `Till 5th / 10th / 15th / 20th / 25th / 30th(31st)`; company-wide (`employee_id NULL`) or per-employee.
* Metrics: new sales, EMI, total collection, total/fair/FB leads, HP/P/FUP, outdoor visits, indoor CX, total calls, sold (fair/FB/other), GL, hold, cancel, admin notes.
* The old **Performance & Collection Report** frontend (`/reports/performance-collection`, print, Excel export) was **removed**; the Monthly Tracker replaces it. The backend endpoints (`employee-performance-collection`, `milestone-checkpoints`, `customer-detail`) and `PerformanceCollectionService` remain — the tracker reuses its hierarchy helper.
* `employee-performance-collection` still accepts `date_from`/`date_to` (kept inside one month; target = daily target × days; `is_partial_period`, `period_days` in the response), but no page uses it now.

### N. Performance Report / Scorecard (formerly "Monthly Tracker") (`/reports/performance`, Admin & Sub-Admin)
Replaces the old Performance & Collection report. On screen it uses the old report's dashboard design (`components/reports/monthly-tracker-screen.tsx`); print uses the paper layout (`monthly-tracker-sheet.tsx`). Matches the paper template "Monthly Tracker | Sunset Group": one employee per A4 landscape page.
* **Service**: `backend/app/services/monthly_tracker_service.py`; endpoints `backend/app/api/v1/endpoints/monthly_tracker.py` (`GET /monthly-tracker?month=YYYY-MM&employee_id=&date_from=&date_to=`, `GET|PUT /monthly-tracker/inputs`, `PUT /monthly-tracker/twd`).
* **TWD** (total working days) is stored in `app_settings` namespace `scorecard`, key `twd:YYYY-MM`; default **26**.
* **Admin-only inputs** (`/reports/performance/inputs`), tables created by `ensure_columns` on startup:
  * `scorecard_monthly_inputs`: Total Present, EMI Client/Monthly/Irregular/Irregular Amount, TB/IRTB/CTB codes. A blank value falls back to the auto value where one exists (EMI Client, TB-CL-QNTY, TB-SH-Col).
  * `scorecard_checkpoint_inputs`: Sheet Score 0–10, Hold, Cancel per checkpoint day (5, 10, 15, 20, 25, month end).
  * `scorecard_client_plan_inputs`: Project, Package, Unit, In/Out Plan, Date-1, Date-2 per customer (key `p:<last 10 phone digits>` or `n:<name>`).
* **Auto from entries**: FB/Fair/Other/Total leads (owned workflow leads), monthly target (`DailyTargets` × 30), New Sales / TB / EMI, HP/P/Fup (live leads for the running month, otherwise the last call-sheet snapshot), total calls, WP calls (`daily_activity_reports.whatsapp_call_count`, counted when a lead is dialed via WhatsApp: `channel: "whatsapp"` on call-outcome), WP text, indoor/outdoor done, sold from Fair/FB/Other (phone match against lead source), EMI collected, collection plan rows (Paid = collections this month, Unpaid = commitments due this month).
* **Scores** (each capped, total capped at 100):
  * Sales 50 = (New Sales + TB + EMI) ÷ monthly target × 50.
  * Call 20 = calls part 16 (target 220 × elapsed working days − 13.75 per Indoor − 27.5 per Outdoor) + WP part 4 (target 30 texts × elapsed working days). Working days skip Fridays and are capped at TWD.
  * Indoor 10 = indoor ÷ TWD × 10. Outdoor 5 = outdoor ÷ TWD × 5. Attendance 5 = Total Present ÷ TWD × 5.
  * Sheet 10 = average of the admin checkpoint scores given so far.
* **Plan**: Expected = (Paid + Unpaid) × Prob% (Prob = commitment percentage of the earliest due commitment; 100% when only paid).
* **Daily / Range view**: optional `date_from`/`date_to` (clamped to the one month). The response gets `is_partial_period`, `period_label`, `period_days` and each tracker a `period_row` (totals for just those days; target = daily target × days, capped at the monthly target). Scores use the period only: attendance = days with a submitted daily report ÷ working days (no Fridays) in the period × 5; `header.total_present` becomes those report days. Weekly rows keep only checkpoints inside the range, counted from `date_from`. Monthly rows stay whole-month. UI: Monthly / Daily / Range toggle on the page; the print link carries the dates so past days can be downloaded.
* Frontend: `components/reports/monthly-tracker-sheet.tsx` (shared layout), `app/reports/performance/{page,print/page,inputs/page}.tsx` (sidebar: "Performance Report" + "Performance Inputs"; old URLs `/reports/monthly-tracker/*` and `/reports/performance-collection/*` redirect here via `next.config.ts`), `types/monthly-tracker.ts`. Tests: `backend/tests/test_monthly_tracker.py`.

### O. App Call Report — Sunset Android app upload (`/app-call-report`, Admin & Sub-Admin)
* The Flutter app on company phones uploads the call log and per-app foreground time. API contract for the app developer: `docs/sunset-app-api.md` (kept locally, `docs/` is git-ignored).
* **Auth**: shared key in the `X-App-Key` header, checked against `MOBILE_APP_KEY` in the backend `.env` (empty = upload disabled, 503). The key ships inside the APK; rotate it by changing `.env` and releasing a new APK.
* **Employee match**: rows store the normalized company SIM number (last 10 digits). Reports match it to `users.phone` at read time, so fixing a phone number re-attributes old data. Numbers matching nobody are listed as "unmatched" and never counted.
* **Tables** (created by `ensure_columns.py`): `app_devices` (latest status and permissions per install), `app_call_records` (unique `device_id + client_id`, retries are duplicates), `app_usage_daily` (unique `device_id + usage_date + package`; a newer value replaces the old one; optional `intervals` JSON).
* **Office split**: intervals are merged, so overlaps are not double-counted, then clipped to office hours (`APP_OFFICE_START`, `APP_OFFICE_END`, `APP_OFFICE_OFF_DAYS`; default 10:00–19:00 every day, no off day). When any row has only a daily total, the split is `null` ("n/a"), never 0. WhatsApp (`com.whatsapp`, `com.whatsapp.w4b`) is a work app: ignored on upload and in reports (`EXCLUDED_PACKAGES`).
* Separate from the web dialer Call Logs (§ call-logs); Daily Reports and Performance Report do not use this data.
* Files: `backend/app/{models,schemas,services}/app_activity*.py`, `endpoints/app_activity.py`, `frontend/app/app-call-report/page.tsx`, `types/app-activity.ts`. Tests: `backend/tests/test_app_activity.py`.

---

## 5. Somikoron CRM Integration (Admin & Sub-Admin only)

`backend/app/services/crm_service.py`, endpoints under `/api/v1/crm`.

* **Connection**: logs in to the Somikoron CRM web app (session cookies + dynamic token, 1h session TTL) or uses `CRM_AUTH_TOKEN`, then reads the DataTables `lead_data` endpoint. `GET /crm/status`, `GET /crm/debug`.
* **Lead Directory** (`GET /crm/leads`, frontend `/leads`): live CRM feed with search (debounced, native CRM keyword filter for phones), project/status filters, detail modal, CSV export. 5-minute in-memory cache.
* **Full Background Sync** (~53k leads): `POST /crm/full-sync/start`, `GET /crm/full-sync/status`, `POST /crm/full-sync/cancel`. Aggregated pipeline cached in memory and on disk.
* **Lead Pipeline & Distribution** (`GET /crm/pipeline-summary`, `GET /crm/executives/{name}/leads`, frontend `/lead-pipeline`): HP/P auditing command center per executive, dynamic CRM stage detection with filter pills, lead-source breakdown per employee (Hold/Cancel/Sold shown as counts), time-window aggregation, analysis depth selector (1,500–5,000 sampled leads), executive drilldown. Assignment resolves by assigned executive `user_name` before creator `cr_name`.
* **Phone Index & Deduplication**: `crm_phone_index` table (normalized phone → CRM lead info). `POST /crm/sync-phone-index` (adaptive batching, auto-resume), `GET /crm/phone-index-status`, `POST /crm/cancel-phone-index-sync`. `POST /crm/deduplicate` checks uploaded CSV phones against the index with a live-CRM fallback search.
* ⚠️ Sync state, cookies and caches are **class-level in-memory**; run the backend as a **single worker** or sync progress/cancel will be inconsistent.

---

## 6. Progressive Web App (PWA) Architecture

The application is a fully compliant PWA designed to give employees an app-like, full-screen native mobile experience on Android and iOS devices.

### A. Manifest & Display Mode (`frontend/public/manifest.json` & `frontend/app/manifest.ts`)
* `"display": "standalone"`: Eliminates the browser URL bar, navigation bar, and tab interfaces.
* `"background_color": "#ffffff"`: Clean white splash screen matching the brand logo.
* `"theme_color": "#10b981"`: Emerald green status bar tint.
* Shortcuts: Direct jump to `/calls` and `/reports` on supported launchers.

### B. High-Resolution Icon Suite (`frontend/public/`)
* `icon-192x192.png`, `icon-512x512.png`, `maskable-icon-512x512.png` (20% safe zone), `apple-touch-icon.png` (180×180, solid white background).

### C. Lightweight Service Worker (`frontend/public/sw.js`)
* Auto-registers on client load.
* **Cache-First**: Static icons, manifest, and branding images.
* **Network-First**: HTML pages and client routes with offline fallback.
* **API Bypass**: Bypasses cache entirely for all `/api/` calls.

### D. Installation UX Components:
1. **`PwaProvider` (`frontend/components/pwa-provider.tsx`)**: `beforeinstallprompt` handling, standalone detection, dismissible mobile install banner (hidden on PC, dismissal persisted in localStorage), iOS "Share → Add to Home Screen" guide.
2. **`PwaInstallButton` (`frontend/components/pwa-install-button.tsx`)**: sidebar install button; shows `PWA Installed` badge in standalone mode.

### E. Mobile UX
* Fixed bottom navigation bar (`components/layout/bottom-nav.tsx`), collapsible desktop sidebar, native mobile card views on most tables (calls, meetings, sales, reports, employees, settings, leaderboard), touch steppers, tap-to-call, sticky modal headers/footers.

---

## 7. Key Database Schema & Models

```mermaid
erDiagram
    TEAMS ||--o{ USERS : "contains"
    USERS ||--o{ USERS : "reports_to (C.O. / T.L.)"
    USERS ||--o{ DAILY_ACTIVITY_REPORTS : "submits"
    DAILY_ACTIVITY_REPORTS ||--o{ CALL_ACTIVITY_ENTRIES : "contains"
    DAILY_ACTIVITY_REPORTS ||--o{ MEETING_ACTIVITY_ENTRIES : "contains"
    DAILY_ACTIVITY_REPORTS ||--o{ SALES_COLLECTION_ENTRIES : "contains"
    DAILY_ACTIVITY_REPORTS ||--o{ OUTDOOR_VISIT_LOGS : "optional link"
    USERS ||--o{ DAILY_TARGETS : "assigned"
    USERS ||--o{ LEADS : "owns / delegated"
    LEADS ||--o{ LEAD_CALL_LOGS : "call history"
    LEADS ||--o{ LEAD_TRANSFER_LOGS : "transfer audit"
    USERS ||--o{ OUTDOOR_VISIT_LOGS : "logs"
    USERS ||--o{ MILESTONE_CHECKPOINTS : "per-employee (or NULL = company)"

    USERS {
        int id PK "8-digit YYYY####"
        string full_name
        string username
        string email
        string phone
        string role "admin | sub_admin | co | tl | employee"
        string designation
        int team_id FK
        int reporting_manager_id FK "self-referential"
        int client_count
        int client_share_count
        timestamp password_changed_at "session invalidation"
        boolean is_active
    }

    TEAMS {
        int id PK
        string name "Group Name (e.g. Gazi Sir Group)"
        string director_name "Director / GL Head"
        int display_order
        boolean is_active
    }

    DAILY_ACTIVITY_REPORTS {
        int id PK
        int employee_id FK
        date report_date
        string status "draft | submitted"
        timestamp submitted_at
        text notes
        int whatsapp_package_text_count
    }

    CALL_ACTIVITY_ENTRIES {
        int id PK
        int report_id FK
        string lead_category "high_potential | potential | follow_up | facebook | fair_leads | new_cold_leads | reference | personal | other_not_reached"
        int till_today_status "Starting / Total Leads"
        int slot_10am_1pm
        int slot_2pm_5pm
        int slot_5pm_6pm
        int total_dialed
        int total_connected
        int total_duration_minutes
        int lead_status_hp
        int lead_status_p
        int lead_status_fub
        int lead_status_ni
        text notes
    }

    MEETING_ACTIVITY_ENTRIES {
        int id PK
        int report_id FK
        string activity_type
        int till_today_value
        int slot_10am_1pm
        int slot_2pm_5pm
        int slot_5pm_6pm
        int total_count
        int total_duration_minutes
    }

    SALES_COLLECTION_ENTRIES {
        int id PK
        int report_id FK
        string category "new_sales_collection | tb_collection | emi_collection | *_commit_payment_N"
        numeric amount "15, 2 BDT"
        string customer_name
        string customer_phone
        int commitment_percentage "10..100"
        date expected_payment_date
        int reschedule_count
        jsonb reschedule_history
    }

    LEADS {
        int id PK
        string name
        string phone
        string source "fb_lead | fair_lead | cold_lead | reference | personal"
        string status "hp | p | fup | ni | nr"
        int assigned_to_id FK
        int created_by_id FK
        int delegated_to_id FK "temporary sharing"
        timestamp delegated_at
        boolean is_onboarded
        timestamp onboarded_at
        int onboarded_by_id FK
        text onboard_response "webhook result"
        date lead_date
        timestamp last_called_at
        int total_calls_count
        boolean is_active
    }

    LEAD_CALL_LOGS {
        int id PK
        int lead_id FK
        int caller_id FK
        string from_status
        string to_status
        timestamp called_at
        int call_duration_seconds
        text notes "remarks"
    }

    LEAD_TRANSFER_LOGS {
        int id PK
        int lead_id FK
        int from_employee_id FK
        int to_employee_id FK
        int transferred_by_id FK
        string lead_status_at_transfer
        string reason
        timestamp transferred_at
    }

    OUTDOOR_VISIT_LOGS {
        int id PK
        int report_id FK "nullable"
        int employee_id FK
        date visit_date
        string visit_type "client_site | fair | outdoor | indoor | team | mg"
        string title
        string departure_time
        string return_time
        int duration_minutes
        string status "in_progress | completed"
        boolean is_present
    }

    MILESTONE_CHECKPOINTS {
        int id PK
        string month "YYYY-MM"
        int employee_id FK "NULL = company-wide"
        int checkpoint_day "5..31"
        string label "Till 5th ..."
        numeric new_sales
        numeric emi
        numeric total_collection
    }
```

Other tables: `daily_targets` (see §4F), `notices`, `app_settings` (namespace/key/value store — namespaces include `kpi_rules`, `integrations`, `lead_categories`, `time_slots`, `general`), `crm_phone_index`.

---

## 8. Major Frontend Routes & Modules

| Route | File Path | Access Level | Functionality |
|---|---|---|---|
| `/` | `app/page.tsx` | All Authenticated | KPI dashboard, date preset pills, target vs achievement, leaderboard, financial charts (admin), reminders. |
| `/calls` | `app/calls/page.tsx` + `components/leads/lead-dialing-dashboard.tsx` | All | Tabs: **Calling** (lead-wise dialing, outcome modal, share/take back, onboard, WhatsApp), **Call Sheet** (slot spreadsheet, NR, WP package counter, Reference/Personal rows), **Onboarded**. |
| `/meetings` | `app/meetings/page.tsx` | All | Customer list (by category / stage) → Indoor / Outdoor meeting with time dropdowns; onboarded customers (EMI / TB / New Share); Team · MG · Fair; daily slot sheet. Components in `components/meetings/`. |
| `/reports/meetings` | `app/reports/meetings/page.tsx` | Admin, Sub Admin | Meeting Report: per-executive meetings, clients / guests, EMI / TB / New Share, cancels; meeting list; CSV export. |
| `/sales` | `app/sales/page.tsx` | All | Daily cash transactions, commitments pipeline, reschedule audit, 10–100% selector, payment method, joint customers. |
| `/onboarded-leads` | `app/onboarded-leads/page.tsx` + `components/leads/onboarded-leads-view.tsx` | All | Onboarded leads list with webhook status, retry & bulk resend. |
| `/reports` | `app/reports/page.tsx` | All | Paginated report history, search, filter pills, CSV export. |
| `/reports/print` & `/reports/[id]/print` | | All | Multi-day summary (7/30-day, yearly) and single daily report vouchers. The daily voucher shows: KPI row (calls dialed/connected, **call target** vs dialed with the meeting reduction, time, cash, commitments); for admin / sub admin a **Phone (Sunset App)** line (outgoing, connected, incoming, missed, talk time); the call matrix (HP / P / FUP / NI); priority clients; meeting slot table (incl. Fair Duty Time); **2.1 Meetings of the Day** (time, type, customer, category / stage, purpose, clients · guests, done / cancelled with reason); collections; sign-off. Times are printed in Dhaka time. The CSV from this page adds the same meeting list as section 3.1. |
| `/call-logs` | `app/call-logs/page.tsx` | Admin & Sub-Admin | Every lead call (date range, employee, search) with the duration recorded at call time (`lead_call_logs.call_duration_seconds` = time from dial until the caller returned to the app), plus calls / total / average. Not used in any report. |
| `/app-call-report` | `app/app-call-report/page.tsx` | Admin & Sub-Admin | Calls and app usage uploaded by the Sunset Android app; Calls / App Usage tabs, per-employee detail, unmatched SIM numbers. See §4.O. |
| `/reports/performance` (+ `/print`, `/inputs`) | | Admin & Sub-Admin | Performance Report scorecard (one A4 landscape page per employee) and the admin inputs page. See §4.N. |
| `/reports/executive-collection` (+ `/print`) | | Admin & Sub-Admin | Executive-wise Collection Sheet (Groups → C.O. groups → Executives), frozen columns, mobile cards, A4 landscape print. |
| `/lead-pipeline` | `app/lead-pipeline/page.tsx` | Admin & Sub-Admin | CRM Lead Pipeline & Distribution command center. |
| `/leads` | `app/leads/page.tsx` | Admin & Sub-Admin | CRM Leads Directory, full sync, phone index, CSV deduplication, lead transfer. |
| `/teams` | `app/teams/page.tsx` | Admin & Sub-Admin | Group & Team hierarchy tree. |
| `/employees` | `app/employees/page.tsx` | Admin & Sub-Admin | Staff directory, ID editing, password reset, quick/batch assign, bulk CSV import (smart upsert, preserves C.O./T.L. roles if Role column omitted). |
| `/settings` | `app/settings/page.tsx` | Admin & Sub-Admin | Targets, call-credit (`kpi_rules`) settings, onboard webhook URL/API key. |
| `/notices` | `app/notices/page.tsx` | All Authenticated | Notice board. |
| `/profile` | `app/profile/page.tsx` | All Authenticated | My Profile & Change Password. |
| `/login` | `app/login/page.tsx` | Public | Sign in (password eye toggle). |

Shared frontend modules: `lib/api.ts` (API client), `lib/auth-context.tsx`, `lib/notice-context.tsx`, `lib/export-report-csv.ts`, `types/index.ts`, `components/ui/index.tsx`, `components/supervisor-bar.tsx`, `components/layout/*` (sidebar, topbar, bottom-nav, notification-bell).

---

## 9. Backend API Map (`/api/v1`)

| Prefix | File | Key endpoints |
|---|---|---|
| `/auth` | `auth.py` | `login`, `refresh`, `logout`, `me`, `change-password` |
| `/reports` | `reports.py` | CRUD, `by-date/{date}`, `{id}/submit`, `{id}/reopen`, `{id}/summary`, `employee-performance-collection`, `executive-collection`, `customer-detail`, `milestone-checkpoints` (GET/POST/DELETE) |
| `/app-activity` | `app_activity.py` | App (X-App-Key): `ping`, `calls/sync`, `usage/sync`. Admin: `report`, `calls?sim_number`, `usage?sim_number` (max 3-month range); `DELETE data?sim_number` (full Admin only, removes all calls/usage/devices of that SIM) |
| `/fairs` | `fairs.py` | `GET ?current`, `GET report` (admin), `POST`, `PUT /{id}` (admin), `DELETE /{id}` (full admin); `POST leads/check`, `POST leads`, `GET leads?which=recent\|no_name\|no_fair`, `PUT leads/details`, `PUT leads/fair` |
| `/crm-assignments` | `crm_assignments.py` | `POST refresh` (anyone, once a minute), `GET status`, `POST sync` (admin / sub admin); `PUT token`, `DELETE token` (full admin): Sunset CRM New Assignment pull |
| `/call-logs` | `call_logs.py` | `GET ?date_from&date_to&employee_id` (Dhaka days, newest first, max 2,000 rows); admin only |
| `/monthly-tracker` | `monthly_tracker.py` | report, `inputs` (GET/PUT), `twd` (PUT); admin only |
| `/reports/{id}/calls` | `calls.py` | GET/PUT entries, `carry-forward` |
| `/reports/{id}/meetings`, `/meetings/*`, `/fair/*`, `/outdoor-logs` | `meetings.py` | meeting sheet, customers list (`GET /meetings/customers`), admin Meeting Report (`GET /meetings/report`), meeting create / edit (`PUT /outdoor-logs/{id}`) / delete, older live start/end and fair start/return |
| `/reports/{id}/sales-collections`, `/sales-collections/*` | `sales_collections.py` | entries, commitments pipeline |
| `/dashboard` | `dashboard.py` | `summary`, `call-trends`, `lead-breakdown`, `sales-collection`, `employee-performance`, `performance-leaderboard`, `financial-trend` |
| `/employees` | `employees.py` | CRUD, `bulk-upload` |
| `/settings`, `/targets` | `settings.py` | namespaced settings, targets CRUD (`?kind=call|sales` on PUT / DELETE), `POST /targets/bulk` (call or sales target for picked employees or the default) |
| `/reminders` | `reminders.py` | reminders feed |
| `/notices` | `notices.py` | list, `text`, `pdf`, `{id}/review`, delete |
| `/teams` | `teams.py` | CRUD, `{id}/assign`, `GET hierarchy/export` (`{filename, csv}`), `POST hierarchy/import` (`{csv, apply}`) — admin |
| `/crm` | `crm.py` | see §5 |
| `/leads-workflow` | `lead_workflow.py` | list/create, `summary`, `pipeline-summary`, `{id}/call-outcome`, `{id}/call-logs`, `delegate`/`revoke-delegation` (+ bulk), `shareable-colleagues`, `transfer-preview`, `transfer`, `transfer-history`, `{id}/onboard`, `{id}/resend-onboard`, `{id}/deed-request`, `onboarded`, `onboarded/resend-all`, delete |

Backend layering: `endpoints → services → repositories → models`, Pydantic schemas in `app/schemas/`.

---

## 10. Development & Deployment Guide

### Local Development Setup:
```powershell
# 1. Clone & enter repository
git clone https://github.com/sunsetgroupbd/sunsetcallactivity.git
cd sunsetcallactivity

# 2. Backend Setup
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000   # or dev.ps1 / dev.bat

# 3. Frontend Setup (in a separate terminal)
cd frontend
npm install
npm run dev
```

Helper scripts: `backend/scripts/seed_dev.py`, `seed_demo_data.py`, `reset_data.py`. Tests: `pytest` in `backend/tests/` (covers auth, calls, commitments, dashboard, financials, permissions, reminders, reports — **no tests yet** for leads workflow, CRM, onboarding, outdoor visits, or call-target reduction).

### Production VPS Deployment (FastAPI + PostgreSQL Docker):
```bash
cd ~/sunsetcallactivity
git pull origin main

# Backend restart
cd backend
docker compose up -d --build

# Frontend rebuild (if self-hosted / PM2)
cd ../frontend
npm run build
pm2 restart all
```

---

## 11. Known Caveats

1. **C.O./T.L. have no team-scoped data access** (see §3) — only admin/sub-admin can view other employees' reports.
2. **CRM service state is in-memory** — keep a single uvicorn worker (see §5).
3. **`SECRET_KEY`** default in `config.py` is a placeholder; production `.env` must override it.
4. **Off-hours calls** in the lead-wise workflow are bucketed into Slot 1 (before 10 AM) or Slot 3 (after 5 PM, including after 7 PM).
5. **Schema changes** must be added to `ensure_columns.py` (Alembic is unused).

---

## 12. Recent Key Commits Reference

* `8a17b91`: Remove redundant Hot & Follow-Up Leads card/modal from Daily Call Activity.
* `ef3f781`: Invalidate all active sessions and auto-logout on password change.
* `56e3fd8`: My Profile page and self-service Change Password for all roles.
* `773d877`: Reference & Personal rows on Call Sheet; auto-sync Total Leads from live lead inventory.
* `0f19492`: Preserve HP/P/FUP lead stage when logging NR.
* `de942f7`: WhatsApp dial tracking button and daily WhatsApp package text counter.
* `d9ca835`: Cascade employee ID updates across all referencing FKs incl. `reporting_manager_id`.
* `6355824`: 1-click retry sync and bulk resend for onboarded leads.
* `1b2d783`: Time-wise and full-day fair duty call reduction with admin settings.
* `3be83a9`: 1-tap live meeting tracker with auto-timer and past meeting logger.
* `1da149c`: Permanent lead onboarding with external webhook dispatch.
* `991c850`: Per-meeting/visit call quota deductions (30 indoor / 60 outdoor).
* `4c19f14` / `071c10e`: Live CRM deduplication and phone index filter tool.
* `4ff200b`: Outdoor sub-types (Client Visit vs Fair Visit) with departure/return flow.
* `9607bfc` / `67de85a`: Full 53k CRM lead background sync; Lead Pipeline & Distribution command center.
* `79b74a1`: Admin-only permanent lead transfer with audit trail.
* `e91774d`: Temporary lead handover/delegation for absence coverage.
* `f3829bb`: Mandatory call remarks except NR; historical remarks modal.
* `6ac27e2`: Lead-wise dialing workflow with after-call status and auto-reporting.
* `1a30959`: Somikoron CRM leads integration and admin `/leads` page.
* `a2a6cd0`: Full PWA conversion.
* `c356e6b`: Employee ID beside names across staff dropdowns.
* `ac47c13`: Auto-calculated Not Reached (NR).
* `671e5bc`: Commitment percentage (10%-100%) and EMI commitments.
* `450d03d` / `a0edb9c`: Dynamic Team Management CRUD & Executive Collection report.
