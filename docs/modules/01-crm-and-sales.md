# Module Specifications — CRM & Sales

Domain code: `crm`. Delivery phase: **P2** (all modules).

---

### M01 — Lead Management (`crm.leads`)

- **Purpose:** Capture, qualify, assign and convert potential clients into deals.
- **Target users:** Sales manager, account manager, agency owner.
- **Core features:** Lead capture form/API (also from landing pages M18), manual entry, dedupe hints by email/phone, source tracking, status lifecycle (new → contacted → qualified → unqualified → converted), assignment to a user or round-robin rule, tags, notes, activity timeline, bulk import/export, conversion to contact + company + deal.
- **Data owned (logical):** `leads`, `lead_notes`, `lead_status_history`.
- **Data consumed:** users/memberships (M36) for assignment; activities (M05) for timeline; deals (M03) as conversion target.
- **API boundary:** `/api/v1/leads` CRUD + `POST /api/v1/leads/:id/convert` + `POST /api/v1/leads/:id/assign`.
- **Permissions:** `crm.leads.{read,create,update,delete,export}`.
- **Events published:** `crm.lead.created`, `crm.lead.assigned`, `crm.lead.converted` (v1).
- **Events consumed:** `marketing.form.submitted` (create lead when form type is lead), `crm.deal.won` (derive client statistics only, no write).
- **Dependencies:** M05 (activities), M03 (deals), M02 (contacts/companies), M28 (notifications), M31 (integrations), M38 (AI tools).
- **Failure cases:** duplicate conversion (guard with status + idempotent transaction); assignment to inactive member (reject); import with partial invalid rows (row-level report, all-or-nothing per chunk); event handler failure (outbox retries).
- **Testing requirements:** unit tests for qualification transitions and conversion transaction; tenant isolation test (org B cannot read/convert org A lead); permission tests (read vs update vs export); duplicate email handling.

---

### M02 — Contacts & Companies (`crm.companies`, `crm.contacts`)

- **Purpose:** Central client directory linking people and organisations.
- **Target users:** Sales, account managers, finance, project managers.
- **Core features:** Company records (industry, website, size, billing details, owner), contact records with multiple roles (decision maker, billing, technical), contact–company relation, tags, communication history, merge duplicates, export.
- **Data owned (logical):** `companies`, `contacts`, `company_contacts`, `tags`.
- **Data consumed:** files (M12) for avatars/documents; invoices/quotations (M23, M04) linked by `company_id`.
- **API boundary:** `/api/v1/companies`, `/api/v1/contacts`, `/api/v1/companies/:id/contacts`.
- **Permissions:** `crm.companies.{read,create,update,delete}`, `crm.contacts.{read,create,update,delete,export}`.
- **Events published:** `crm.company.created`, `crm.company.updated`, `crm.contact.created` (v1).
- **Events consumed:** `crm.lead.converted` (may create/link), `finance.invoice.paid` (client summary projection, no direct write).
- **Dependencies:** M36 (users), M12 (files), M32 (calendar invite attendees), M38 (AI tools).
- **Failure cases:** deleting a company with open deals/invoices → soft-delete blocked with conflict error listing references; merge keeps canonical ids and rewrites FKs transactionally.
- **Testing requirements:** cascade/restrict checks on delete; merge rewrites references; cross-tenant FK rejection; PII redaction in logs.

---

### M03 — Sales Pipeline & Deals (`crm.deals`)

- **Purpose:** Visual and API-driven sales pipeline with forecasting.
- **Target users:** Sales manager, account manager, owner.
- **Core features:** Configurable pipelines and stages, drag/status transitions with required fields, deal value/currency/probability/expected close date, weighted forecast, win/loss reasons, stage aging, per-owner views, stale-deal alerts.
- **Data owned (logical):** `pipelines`, `pipeline_stages`, `deals`, `deal_stage_history`.
- **Data consumed:** companies/contacts (M02), users (M36), quotations (M04).
- **API boundary:** `/api/v1/pipelines`, `/api/v1/deals`, `POST /api/v1/deals/:id/stage`.
- **Permissions:** `crm.deals.{read,create,update,delete,export}` (pipeline configuration governed by `crm.deals.manage_config` folded into `crm.deals.manage`).
- **Events published:** `crm.deal.created`, `crm.deal.stage_changed`, `crm.deal.won`, `crm.deal.lost` (v1).
- **Events consumed:** `crm.quotation.approved` (optional stage nudge), `crm.lead.converted`.
- **Dependencies:** M02, M04, M30 (automation triggers), M29 (reporting), M38.
- **Failure cases:** stage transition out of order when stage rules require sequence → 422 with allowed transitions; deleting a stage in use → blocked; lost/won terminal state edits limited to reason/notes unless reopened (audited).
- **Testing requirements:** stage transition rules, forecast calculation math (weighted by probability), RLS isolation, concurrent updates use optimistic concurrency (`updated_at`/version check).

---

### M04 — Quotations, Proposals & Approvals (`crm.quotations`)

- **Purpose:** Build, send and approve priced proposals before work begins.
- **Target users:** Sales manager, account manager, owner/finance approver.
- **Core features:** Line items (description, qty, rate, discount, tax rate), totals with per-line and document-level discount, currency, versioned proposals, PDF generation (M33), internal approval workflow above discount/value thresholds, status lifecycle (draft → sent → accepted/declined/expired), e-sign acceptance acknowledgement (no proprietary e-sign; confirmation record).
- **Data owned (logical):** `quotations`, `quotation_items`, `quotation_versions`, `quotation_approval_requests`.
- **Data consumed:** companies/contacts (M02), deals (M03), documents generator (M33), approval engine (M13).
- **API boundary:** `/api/v1/quotations` CRUD, `POST /quotations/:id/send`, `POST /quotations/:id/approve|reject`, `GET /quotations/:id/pdf`.
- **Permissions:** `crm.quotations.{read,create,update,delete,approve}`.
- **Events published:** `crm.quotation.sent`, `crm.quotation.approved`, `crm.quotation.rejected`, `crm.quotation.accepted` (v1).
- **Events consumed:** `delivery.approval.resolved`.
- **Dependencies:** M13 (approval engine), M33 (PDF), M03, M02, M28.
- **Failure cases:** approving below-threshold quote without approval → 403/422; sending a modified quote must create new version; currency mismatch with company → explicit override required; PDF service failure does not block save (generation is async with job status).
- **Testing requirements:** money rounding (integer minor units / decimal), discount+tax math, approval threshold matrix, version immutability after send, tenant isolation.

---

### M05 — Activity & Task Management (`crm.activities`)

- **Purpose:** Personal and team to-do list of sales/service activities (calls, emails, follow-ups, reminders).
- **Target users:** All internal members.
- **Core features:** Quick-add activities linked to any entity (`entity_type`, `entity_id`), due dates, priority, reminders/overdue detection (scheduled jobs), complete/snooze, my-day view, assignment.
- **Data owned (logical):** `activities`, `activity_reminders`.
- **Data consumed:** leads, deals, companies, contacts (M01–M03).
- **API boundary:** `/api/v1/activities` CRUD + `POST /activities/:id/complete`.
- **Permissions:** `crm.activities.{read,create,update,delete}`.
- **Events published:** `crm.activity.created`, `crm.activity.completed`, `crm.activity.overdue` (v1).
- **Events consumed:** none required (reminder scheduler emits overdue).
- **Dependencies:** M28 (reminders), M32 (calendar), M30, M38.
- **Failure cases:** due reminder job duplicates → dedupe per activity/reminder id; linked entity deleted → activity preserved with soft link (display "deleted item").
- **Testing requirements:** overdue scheduling boundaries (timezone-aware), ownership rules (assignee or manager), RLS.

---

### M06 — Meeting & Appointment Scheduling (`crm.meetings`)

- **Purpose:** Schedule internal and client meetings and capture outcomes.
- **Target users:** Sales, account managers, leadership, HR (interviews via M22).
- **Core features:** Create meetings with attendees (internal users and external emails), timezone-aware times, location/meeting URL, reminders, outcome notes, link to entities, availability checks against internal calendar (M32), booking links (public availability page, later phase).
- **Data owned (logical):** `meetings`, `meeting_attendees`, `meeting_outcomes`.
- **Data consumed:** users, calendar events (M32), contacts (M02).
- **API boundary:** `/api/v1/meetings` CRUD + `POST /meetings/:id/complete`.
- **Permissions:** `crm.meetings.{read,create,update,delete}`.
- **Events published:** `crm.meeting.scheduled`, `crm.meeting.completed`, `crm.meeting.cancelled` (v1).
- **Events consumed:** `comm.calendar.event_cancelled` (sync cancellation).
- **Dependencies:** M32, M28, M31 (calendar sync), M34 (meeting notes).
- **Failure cases:** double-booking when internal attendee busy → conflict 409 unless `force`; timezone/DST errors → store UTC, render in viewer zone; external invitation delivery failure recorded, meeting still saved.
- **Testing requirements:** DST/timezone conversion cases, conflict detection, recurring meeting expansion boundaries, RLS.
