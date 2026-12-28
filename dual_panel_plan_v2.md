# ScaleOn OS — Dual-Panel Plan v2 (Freelancer Panel & Agency Panel)

> [!NOTE]
> This is a **plan only** — no application code or database schema has been modified. Code status tags and counts are carried over from v1 and have **not** been re-verified against the repository. Tax and privacy points were web-checked on 28 Dec 2026, mostly against secondary sources; a CA and a lawyer must confirm them before release.

---

## 0. What Changed from v1

| # | Problem in v1 | Fix in v2 |
| --- | --- | --- |
| 1 | Used 1961-Act references (44ADA, 194J/194C, Form 26AS) as current | Income-tax Act, 2025 applies from 1 April 2026; old references kept only for earlier years |
| 2 | Phase 2 needed clients to sign, pay and approve, but the Client Hub came in Phase 4 | Secure client links move into the first release |
| 3 | AI sat in the Freelancer sidebar and features, but the live LLM came in Phase 5 | AI item hidden until it ships |
| 4 | `workspaceType` and `panel.*` feature keys both decided the panel | `workspaceType` picks the UI; entitlements alone control access |
| 5 | No way for ScaleOn to charge its own customers | Subscription billing added before paid launch |
| 6 | No privacy, security, operations or launch plan | New sections 8 and 9 |
| 7 | MVP was too large to validate quickly | Split into Release 1 (core money loop) and Release 2 |
| 8 | Downgrade rule clashed with guest collaborators | Guests do not count as internal members |

---

## 1. Executive Summary & Core Strategy

**Recommendation:** Build **one shared multi-tenant backend** and expose **two distinct panel experiences** — **Freelancer Panel** and **Agency Panel** — driven by:

1. A workspace type (`workspace_type: 'freelancer' | 'agency'`) on `Organization` (defaulting to `'agency'` for existing rows so nothing breaks).
2. Existing **feature entitlements** (`Feature`, `PlanFeature`, `OrganizationFeatureEntitlement` in [platform.prisma](file:///x:/Codes/Projects/ScaleOn_OS_management_software/database/schema/platform.prisma)) — never hard-code `if (plan === 'agency')` inside feature controllers.
3. Dedicated **role templates** (`solo_freelancer` alongside the existing 9 agency templates in [role-templates.ts](file:///x:/Codes/Projects/ScaleOn_OS_management_software/packages/permissions/src/role-templates.ts)).
4. **Progressive disclosure in the UI** — Freelancer Panel stays fast, calm, and solo-first (no HR, departments, teams, or RBAC clutter); Agency Panel unlocks full multi-role operations, profitability, utilization, client portals, and team governance.
5. **One-click Freelancer → Agency Upgrade** — because every record already belongs to `organizationId` (not `userId`), upgrading a solo freelancer into an agency preserves every client, proposal, contract, project, time log, and invoice with zero data migration.

---

## 2. Research Summary: Real Workflows & Pain Points

### A. Freelancers (Solo Operators & Independent Consultants)
Benchmarked against **Bonsai, HoneyBook, Moxie, Plutio, Indy**, plus India-first platforms (**Refrens, Zoho Invoice/Books, ClearWork, BillForge, FreelanceBook**).

- **How they work daily:** Wear every hat at once — lead finder, pitcher, contract negotiator, delivery specialist, project manager, timekeeper, collector, and tax filer. Rapid context-switching across 2–8 active clients.
- **Top pain points:**
  1. **Unpaid pre-sales (proposals & scoping):** Hours spent building custom proposals and SOWs only to get ghosted; underpricing due to fear of losing the deal.
  2. **Handshake agreements & legal risk:** Starting work without a signed contract, missing kill fees, uncapped revision rounds, or premature IP transfer.
  3. **Leaky billable revenue (time tracking):** Forgetting to log calls, micro-revisions, and chat messages; guessing hours on Fridays.
  4. **Cash flow crunches & awkward chasing:** Manual invoicing, inconsistent billing cycles, delayed payments, and chasing overdue clients personally.
  5. **Scope creep:** "Quick favors" outside the agreed SOW quietly doubling workload with zero extra pay.
  6. **Tax & compliance dread:** Mixing personal/business expenses; India-specific needs around **GST (CGST/SGST/IGST, SAC codes, LUT for zero-rated exports)**, **TDS tracking** (section 393; matched to Form 168 from tax year 2026-27), and **presumptive-scheme** (section 58, formerly 44ADA) receipts tracking.
  7. **Tool overload:** Don't want enterprise PM boards, HR portals, departments, or complex RBAC — they lose 20–30% of their week to admin friction.

### B. Agencies (Digital, Creative, Dev & Consulting Teams)
Benchmarked against **Productive, Scoro, Accelo, Ravetree, Teamwork, Float, ManyRequests, SuiteDash**.

- **How they work daily:** Multi-role coordination across founders, sales/BD, account managers, PMs, delivery specialists, contractors, HR, and finance — juggling projects, monthly retainers, SLAs, client approvals, and team capacity.
- **Top pain points:**
  1. **Scope creep killing margins:** Unbilled revisions and informal client requests approved by account managers without change orders or budget adjustments.
  2. **Capacity & utilization blind spots:** Overloading top performers while others sit idle; pitching new work without role-level bandwidth visibility (realistic billable target is ~75–80% after PTO/meetings).
  3. **Retainer & SLA leakage:** Hard to track recurring hour burn, rollovers, over-servicing alerts, and response/resolution SLA breaches in generic PM tools.
  4. **Fragmented client approvals:** Feedback scattered across emails, WhatsApp, Slack, and PDFs from conflicting client stakeholders — no single decision-maker (SPOC) or versioned sign-off.
  5. **Contractor / bench management:** Poor briefing templates, inconsistent quality, hourly over-billing, and no vetted contractor bench or scorecard.
  6. **Delayed profitability visibility:** Not knowing real-time gross margin per client, project, or service line until month-end accounting (missing WIP, labor cost vs billable rate, vendor costs).
  7. **White-label client experience:** Clients seeing third-party branding/links instead of a polished branded portal (`portal.youragency.com`).

### C. Key Architectural Research Insight (Dual-Mode SaaS)
- Always scope resources to a **Workspace / Organization** (never directly to `userId`). ScaleOn OS already does this via `organizationId` + PostgreSQL forced RLS.
- Decouple **billing plans** from **feature flags/entitlements** so you can sell Freelancer, Freelancer Pro, Agency Starter, Agency Scale, or hybrid packs without code rewrites.
- Support a **Workspace Switcher** so a freelancer who also works inside a client's or partner's agency can switch between their solo workspace and an agency workspace seamlessly (ScaleOn OS already supports multi-org switching in [SessionProvider](file:///x:/Codes/Projects/ScaleOn_OS_management_software/apps/web/src/components/SessionProvider.tsx)).

---

## 3. Freelancer Panel — Complete Feature Blueprint

**Design philosophy:** *Minimal, fast, money-and-client focused.* Every screen answers: *"Who owes me, what's due today, what's out of scope, and how much should I save for tax?"*

### Sidebar Navigation (8 concise top-level items)
1. **Today (Home Dashboard)**
2. **Clients & Leads** *(merged lightweight CRM)*
3. **Proposals & Contracts**
4. **Projects & Tasks**
5. **Time & Focus** *(timer + timesheet)*
6. **Invoices & Expenses** *(money + tax helper)*
7. **Client Hub** *(lightweight branded share links / portal)*
8. **AI Assistant** *(hidden until the LLM features ship)*
   *(Plus compact footer links: Calendar/Booking, Portfolio/Intake Forms, Settings & Upgrade to Agency)*

### Feature Breakdown (Mapped to Current ScaleOn OS Codebase)

| Category | Feature | Why Freelancers Need It | ScaleOn OS Status |
| --- | --- | --- | --- |
| **Home** | Cash-flow pulse (earned, pending, overdue, tax set-aside est.) | Instant financial clarity without spreadsheets | Extend `analytics` |
| **Home** | "Today's Focus" (due tasks, overdue follow-ups, active timer, unsigned proposals) | Stops daily context-switching | New UI + aggregate API |
| **Intake & CRM** | Lightweight Lead/Client list + simple pipeline (Inquiry → Call → Proposal → Won/Lost) | No heavy enterprise CRM fields needed | Reuse `crm` API (simplified UI) |
| **Intake & CRM** | Public Inquiry / Lead-Capture Form + Service Packages menu | Turns website/social leads into structured briefs (HoneyBook/Moxie pattern) | **New** (public rate-limited form) |
| **Scheduling** | Booking link + availability slots + discovery call outcomes | Eliminates back-and-forth scheduling emails | **New** (M06/M32 lightweight) |
| **Pre-Sales** | All-in-one **Proposal + SOW + Deposit + Contract** flow | Client views, signs, and pays deposit in one link (HoneyBook standout) | **Schema ready** (`sales.prisma`), build API + UI |
| **Legal** | Reusable Contract Templates (NDA, MSA, SOW, kill fee, revision limit, IP transfer on full payment) + E-sign & timestamp | Eliminates risky handshake agreements | **Schema ready** (`Contract`, `ContractVersion`), add e-sign |
| **Legal / Scope** | **Change Request / Out-of-Scope Addendum** (priced extra, client approves before work starts) | Directly stops scope creep & unbilled revisions | **New** (lightweight table + UI) |
| **Delivery** | Simple Projects (Board / List / Milestones) + Deliverables checklist + Revision counter | Track deliverables & cap free revisions without Jira-level clutter | Reuse `projects` API (simplified UI) |
| **Delivery** | Floating / persistent **1-Click Billable Timer** + unbilled hours alert + manual catch-up | Captures "leaky revenue" from calls & micro-tasks | Reuse `time` API + UI timer widget |
| **Delivery** | Simple **Recurring Retainer** hour tracker (hours used / remaining + rollover toggle) | Essential for freelancers on monthly retainers | **New** (extend `Project` with retainer config) |
| **Client Hub** | Branded shareable Client Hub (project progress, deliverables, feedback/approve, files, invoices — magic-link login) | Looks pro without making clients remember passwords | **New** (scoped client access) |
| **Money** | 1-Click **Invoice from Time / Milestone / Proposal** + Auto-Recurring Invoices | Cuts manual billing to seconds | Reuse `finance` API (`FinanceInvoice`, `FinanceRecurringInvoice`) |
| **Money** | **Smart Payment Reminders** (polite pre-due → firm overdue cadence) | Automates awkward chasing | **New** worker job + email templates |
| **Money** | Payment links (UPI QR, Razorpay/Stripe) + Partial/Milestone Payments + Deposit Gate | Faster collections for global & Indian clients | Extend `finance/gateways.service.ts` |
| **Money & Tax** | Expense logging + receipt capture + category deduction tags + Personal/Business split | Stops year-end receipt chaos | Reuse `finance/expenses` API + receipt upload |
| **India Compliance** | **GST Mode**: Registered/unregistered switch, CGST+SGST vs IGST by place of supply, SAC codes, GSTIN validation, reverse charge, LUT export flag with yearly renewal reminder, unique consecutive invoice series per financial year (max 16 characters), receipt vouchers for advances, credit/debit notes | Global tools often handle this poorly | Extend `FinanceSetting` / `FinanceTaxRate` / `FinanceInvoice` |
| **India Compliance** | **TDS Tracker**: Gross billed vs net received, TDS section/code stored by payment date (s.393 from 1 April 2026; 194J/194C before), Form 168 reconciliation (26AS up to 2025-26), missing-certificate follow-up | Prevents tax-time mismatches | **New** fields on `FinancePayment` + TDS ledger view |
| **India Compliance** | **Tax Set-Aside Meter** (user-set %, optional presumptive estimate under s.58 with an eligibility check, advance-tax reminder, CA read-only export) | Reduces year-end shock | **New** calculation + CSV/PDF export |
| **Multi-Currency** | Invoice in USD/EUR/GBP, track INR equivalent & conversion note | Huge for Indian freelancers serving global clients | Extend `finance` currency fields |
| **Growth** | Simple Portfolio / Case-Study links & Testimonial Collector (auto-requested on project completion) | Helps win next client automatically | **New** (Phase 5 / Growth pack) |
| **AI Assistant** | **Freelancer AI Copilot** (in addition to existing 8 read analytics tools): Proposal/SOW writer, **Contract Risk Scanner** (flags missing kill fee/IP clause/uncapped revisions), **Scope Creep Detector** (compares client ask vs baseline SOW → drafts change order), Time Estimator, Tone-escalating Invoice Chaser | Directly saves 5–10 hrs/week of unpaid admin | Extend `apps/api/src/ai` + plug in LLM adapter |

### Deliberately **HIDDEN** in Freelancer Panel (to keep it calm & fast)
- HR, Employees, Interns, Attendance, Shifts, Leave, Recruitment, Certificates, Performance Reviews
- Departments, Teams, Org Chart, Multi-tier RBAC Roles Manager
- Internal Approval Chains, Purchase Orders, Vendor Bill Approvals (unless upgraded or enabled as "Add-on: Subcontractors")
- Platform Admin & complex Audit Log explorers (keep simple Activity History inside each record)
- Complex Enterprise BI matrices

> [!TIP]
> **Smart Subcontractor Bridge (Optional toggle):** Many freelancers occasionally hire 1 collaborator without becoming a full agency. Add a lightweight **"Collaborators (up to 2 external guests)"** entitlement — once they need roles, payroll, or > 2 seats, nudge them seamlessly to upgrade to the Agency Panel.

---

## 4. Agency Panel — Complete Feature Blueprint

**Design philosophy:** *Operational command center with strict RBAC, live profitability, capacity control, and white-label client experience.* Different team members see role-appropriate dashboards (Founder/Executive, Sales, Account Manager, PM, Team Member, HR, Finance).

### Sidebar Navigation (Grouped cleanly by department)
1. **Command Center** *(role-based executive/ops/my-work dashboard)*
2. **Sales & CRM** *(Leads, Pipeline, Companies/Contacts, Service Catalog, Proposals, Contracts, Targets)*
3. **Clients & Portal** *(Client 360, Onboarding, Delivery Handoff, Client Portal Admin, Approvals)*
4. **Delivery & Ops** *(Projects, Tasks, Milestones, Deliverables, Time & Timesheets, Resource Planner)*
5. **Marketing & Growth** *(Campaigns, Content, Social, Email/SMS, Landing Pages/Forms — Phase P3)*
6. **People & HR** *(Employees, Interns, Attendance, Leave, Recruitment, Performance, Learning)*
7. **Finance & Profitability** *(Invoices, Retainers, Payments, Expenses, Vendors/POs, Budgets & Margin, GST/TDS)*
8. **Comms & Docs** *(Internal Chat, Calendar, Knowledge Base/SOPs, Document/PDF Studio)*
9. **Analytics & BI** *(Profitability, Utilization, Pipeline, Retainer Health, Scheduled Reports)*
10. **Automation & Integrations** *(Workflow Builder, Connectors, Webhooks)*
11. **AI Assistant & Voice** *(Workspace copilot + Voice command mode)*
12. **Administration** *(Members, Roles & Permissions, Departments, Teams, White-Label Branding, Billing, Audit & Security)*

### Feature Breakdown (Mapped to Current ScaleOn OS Codebase)

| Category | Feature | Why Agencies Need It | ScaleOn OS Status |
| --- | --- | --- | --- |
| **Command** | Role-based dashboards (Founder margin/cash view, PM risk/capacity view, Sales quota view, Staff "My Work") | Stops manual "what's the status of X?" chasing | Extend `analytics` + `web` |
| **CRM & Sales** | Full Lead pipeline, CSV import, deduplication, custom fields, outreach templates, follow-ups, **Employee Sales Targets** | Repeatable outbound + sales team accountability | **API built** (`crm`), needs UI |
| **Sales & Handoff** | Service Catalog (categories, add-ons, packages), Role-based quoting matrix, Proposals (versions, view tracking, approvals), Contracts + clauses, **Sales → Delivery Handoff** | Quote-to-cash consistency & zero context loss when deals close | **Schema ready** (`sales.prisma` — 33 models), needs API + UI |
| **Client Ops** | Client 360 (contacts, health score, activities, docs, linked projects/invoices), Reusable **Client Onboarding** checklists & intake | Consistent kickoff across dozens of clients | **Schema ready** (`Client*`, `ClientOnboarding`), needs API + UI |
| **Client Portal** | **White-Label Client Portal** (`portal.agency.com`, custom logo/colors/SMTP, zero ScaleOn branding), **Single Point of Approval (SPOC)** designation, Asset **Proofing** (versioned comments/sign-off) | Eliminates chaotic feedback threads & raises perceived agency value | **New** (portal routes + proofing UI + custom domain config) |
| **Scope Control** | Formal **Change Order Workflow** linked to SOW/retainer (cost + timeline impact + client sign-off before entering active queue) | Protects gross margins from unbilled creep | **New** (shared engine with Freelancer Change Requests) |
| **Delivery** | Multi-project portfolio, templates, dependencies, checklists, task reviews, health indicators (green/amber/red), milestone gates, billable/non-billable timesheets & manager approval | Standardized execution across teams | **API built** (`projects`, `tasks`, `time`), needs UI |
| **Retainers & SLA** | **Retainer Management** (monthly hour/fee caps, rollover rules, over-servicing alerts, recurring auto-billing) + **SLA Tracking** (response/resolution timers & breach alerts) | Solves recurring revenue & support-retainer tracking | **New** (extend `projects` + `finance` recurring billing) |
| **Resourcing** | **Resource Allocation & Capacity Planner** (weekly grid by person **and** by role for pitched deals, PTO/holiday sync from HR leave, utilization % heatmaps targeting 75–80%) | Prevents burnout & informs hiring/contractor needs | **New** (connects `projects` + `hr` leave/shifts/holidays) |
| **Contractors** | **Contractor Bench & Vendor Management** (skills, tier, rate card, reliability scorecard, briefing templates, fixed-fee deliverables, POs, vendor bills) | Stops quality dips & margin leaks from ad-hoc freelancers | Extend `FinanceVendor` / `FinanceVendorBill` + bench profile |
| **People & HR** | Employees, employment history, **Interns program** + weekly reports/evaluations/certificates, Attendance/shifts/holidays, Leave ledger & approvals, Recruitment & public careers portal, Performance cycles, Training modules, Announcements | Full workforce lifecycle (huge differentiator for growing agencies in India) | **API built** (`hr`, `attendance`, `recruitment` — 99 endpoints!), needs UI |
| **Finance** | Multi-stage **Approval Policies**, Quotes → Invoices → Credit Notes → Refunds, Recurring Invoices, Expense claims & Reimbursements, Vendor Bills, Payment Gateways & Webhooks, Invoice/Doc templates | Full financial governance & auditability | **API built** (`finance`, `expenses` — 66 endpoints), needs UI |
| **Profitability** | **Real-Time Margin & WIP Tracking** (Revenue vs Logged Labor Cost vs Contractor/Vendor Cost vs Budget burn) by Project, Client, Service Line & Team; Effective Hourly Rate (EHR) | Tells founders *which* clients actually make money | **New** (add employee/role cost rate + profitability service) |
| **India + Global Tax** | Full GST (multi-GSTIN ready, CGST/SGST/IGST, HSN/SAC, reverse charge, LUT exports, **GSTR-1/3B JSON export**, e-invoice/IRN hook), TDS payable (deducted on vendor/contractor bills) & receivable (s.393; 194J/194C for earlier years), multi-currency | Essential for Indian agencies; global-ready via tax-rate config | Extend `finance` (shared tax engine with Freelancer panel) |
| **Comms & Docs** | Internal Chat/Channels (real-time WS), Shared Calendar/ICS, Knowledge Base/SOP Wiki, Branded Document/PDF Studio | Replaces Slack/Notion/PandaDoc sprawl (Phase P3) | Planned (`M27`, `M32`, `M33`, `M34`) |
| **Marketing** | Campaigns, Content Approval Workflow, Social Scheduling, Email/SMS Campaigns, Landing Pages/Forms (Phase P3) | Useful for agencies running internal or client growth ops | Planned (`M14–M18`) |
| **Automation** | Visual **Workflow Builder** (event/schedule triggers, conditions, actions, webhooks, SSRF guard, loop guards, run history) | Automates won deal → onboarding → project → invoice draft | Foundation model exists (`WorkflowRule`/`WorkflowRun`), expand engine |
| **Governance** | Custom RBAC roles, scoped assignments (org/dept/team/project), Departments & Teams, Security Center (active sessions, revoke), Immutable Audit Logs, SSO/2FA ready | Prevents data leaks across teams & client accounts | **Platform Core built + UI live** |
| **AI & Voice** | Workspace AI + **Voice Command Mode** (`/ws/voice` STT/TTS), RBAC-enforced tool calling across CRM/Delivery/HR/Finance/Analytics, Knowledge Base RAG with citations, Human confirmation gate for writes, AI **Margin/Over-service Alerts** & **Meeting→Tasks Summarizer** | Leaders ask "Which retainers are burning over 80%?" or trigger approved actions hands-free | Foundation API built (rule-based + 8 read tools), wire LLM + voice |

---

## 5. Side-by-Side Comparison

| Dimension | Freelancer Panel | Agency Panel |
| --- | --- | --- |
| **Target User** | Solo operator / consultant / independent creator | 2–200+ person agency, studio, consultancy |
| **Seats** | 1 owner (+ optional 1–2 guest collaborators) | Unlimited / tiered seats + client portal users |
| **Navigation** | 8 flat, simple items (zero org-admin clutter) | 12 grouped department hubs, filtered by RBAC |
| **Roles & HR** | Hidden (`solo_freelancer` auto-assigned) | Full 9+ built-in templates, custom RBAC, full HR/Interns/Attendance/Leave/Recruitment |
| **CRM** | Lightweight Clients & Leads + Booking + Intake Form | Full pipeline, targets, outreach, dedup, import, custom fields, Service Catalog |
| **Proposals & Legal** | All-in-one Proposal + Contract + Deposit + Change Request | Versioned multi-approver Proposals, Clause library, Contracts, Sales→Delivery Handoff |
| **Projects & Time** | Simple board/list, revision cap, 1-click timer, basic retainer cap | Full portfolio, dependencies, approvals, timesheet review, Resource Planner, SLAs |
| **Client Experience** | Branded magic-link Client Hub (shareable) | White-label Client Portal (custom domain, SMTP, SPOC approvals, asset proofing) |
| **Finance** | Invoicing, reminders, expenses, Tax set-aside, GST/TDS, presumptive (s.58) estimate | Full AR/AP, approval policies, vendor bills/POs, credit notes, WIP & live Margin/EHR, multi-GSTIN |
| **AI Focus** | Personal admin saver (proposal writer, contract risk scan, scope creep detector, invoice chaser) | Ops & executive copilot (voice queries across org, utilization/margin risk alerts, KB Q&A, workflow triggers) |
| **Pricing Model** | Free / Low flat monthly fee (e.g., Solo / Solo Pro) | Base fee + per-seat / tiered packs (Starter / Growth / Scale) |

---

## 6. Shared Technical Architecture Plan

### A. Database Changes (Prisma — expand-only migrations)

1. **`Organization` in [identity.prisma](file:///x:/Codes/Projects/ScaleOn_OS_management_software/database/schema/identity.prisma):**
   - Add enum `WorkspaceType { freelancer, agency }` and column `workspaceType WorkspaceType @default(agency) @map("workspace_type")`.
   - Add optional `upgradedFromType`, `upgradedAt` (audit history for freelancer → agency upgrades).
   - Add optional white-label portal fields on `OrganizationSetting` (`portalCustomDomain`, `portalDomainVerifiedAt`, `hidePlatformBranding`, `portalSmtpConnectionId`).
2. **Freelancer & Shared Scope/Retainer/Tax Additions:**
   - `ChangeOrder` (shared by Freelancer & Agency — links to `Project` / `Contract`, tracks scope delta, cost, timeline days, status, client approval timestamp, signed snapshot).
   - `BookingLink` / `AvailabilityRule` (lightweight scheduling for discovery calls).
   - `IntakeForm` / `IntakeSubmission` (public lead-capture forms, rate-limited + spam guard).
   - Retainer config fields on `Project` (`billingModel: fixed | hourly | retainer`, `retainerHoursLimit`, `retainerPeriod`, `rolloverEnabled`, `slaResponseMins`, `slaResolutionMins`, `revisionLimit`).
   - Cost-rate fields (`hourlyCostRate`, `billableRate`) on `Employee` / `OrganizationMembership` / `Role` (for Agency WIP & live Margin/EHR calculations).
   - India Tax/TDS extensions on `FinanceSetting`, `FinanceInvoice`, `FinancePayment`, `FinanceVendorBill`: `gstin`, `lutNumber`, `lutValidUntil`, `placeOfSupplyState`, `sacCode`, `exportType`, `tdsSection`, `tdsRate`, `tdsAmount`, `tdsDepositedStatus`, `taxVaultPercent`, `presumptiveScheme` (`none | professional | business`), `taxYear`, `tdsCode`.
   - Client Hub / Portal token & SPOC fields: `isPrimaryApprover` on `ClientContact`, magic-link portal sessions scoped strictly to `clientId` + `organizationId` (RLS enforced!).
   - Contractor bench profile fields on `FinanceVendor` (skills, tier, portfolio URL, scorecard rating, default brief template).
   - Capacity allocations table: `ResourceAllocation` (`organizationId`, `memberId` or `roleKey`, `projectId` or `dealId`, `weekStart`, `allocatedHours`, `allocationType: confirmed | tentative`).
3. **Plans & Feature Entitlements ([platform.prisma](file:///x:/Codes/Projects/ScaleOn_OS_management_software/database/schema/platform.prisma)):**
   Seed distinct `Feature` keys (never check plan names directly in code):
   - `crm.basic`, `crm.team_sales`, `sales.proposals_contracts`, `sales.service_catalog`, `sales.handoff`
   - `delivery.projects`, `delivery.retainers_sla`, `delivery.resource_planner`, `delivery.change_orders`
   - `portal.client_hub`, `portal.white_label`, `portal.proofing`, `portal.custom_domain`
   - `finance.invoicing`, `finance.gst_tds`, `finance.tax_vault`, `finance.vendors_po`, `finance.profitability_wip`, `finance.approval_policies`
   - `hr.full_suite`, `hr.contractors_bench`, `governance.custom_rbac`, `governance.departments_teams`, `governance.audit_viewer`
   - `comm.chat_kb`, `marketing.suite`, `automation.workflows`, `ai.text_copilot`, `ai.contract_risk`, `ai.scope_guard`, `ai.voice`
   - Limit features: `limit.seats`, `limit.active_clients`, `limit.active_projects`, `limit.storage_mb`, `limit.ai_requests_monthly`.
   Seed plans: `freelancer_free`, `freelancer_pro`, `agency_starter`, `agency_growth`, `agency_scale`.

### Data model corrections (override the field list above)
- **Retainers:** use `Retainer` and `RetainerPeriod` tables, not only fields on `Project`, so rollover and past burn stay correct. Keep SLA policies and timers in their own tables.
- **Tax rules:** store rates, thresholds and section codes with effective-from/to dates. Snapshot them on each issued document. Verify TDS codes against official tables before seeding.
- **Issued documents are immutable:** correct invoices with credit/debit notes; a changed contract gets a new version and new signature.
- **Cost rates:** an effective-dated `CostRate` table with its own permission, because it can reveal salaries. Do not put cost on `Role`.
- **Money:** decimal or integer minor units only, with currency and the exchange rate used. Never floating point.
- **Public links:** hashed, expiring, revocable tokens with a single scope; OTP before signing.
- **E-signature:** start with click-to-sign plus OTP, timestamp, IP and document hash. Get legal advice on which contracts need Aadhaar/digital signatures or stamp duty.
- **Payments:** use a licensed gateway and never hold client funds. Verify webhook signatures and process each event once. UPI QR/manual "mark as paid" is the fallback.
- **Guests:** a project-scoped `collaborator` role (max 2), with no access to finance or CRM.
- **Upgrade:** idempotent; running it twice must not duplicate roles.
- **Worker:** retries with backoff, a dead-letter queue and idempotency keys on every job.

### B. Permissions & RBAC ([packages/permissions](file:///x:/Codes/Projects/ScaleOn_OS_management_software/packages/permissions/src/role-templates.ts))
- Add `solo_freelancer` role template (all core client/proposal/project/time/invoice/expense/AI/portal permissions, excluding HR/admin-bloat routes from UI nav even if owner technically retains override rights).
- Add new permission keys for: `portal.white_label.*`, `portal.proofing.*`, `delivery.change_orders.*`, `delivery.retainers.*`, `delivery.resources.*`, `finance.tax_compliance.*`, `finance.profitability.*`, `crm.booking.*`, `crm.intake_forms.*`, `hr.contractors.*`.
- Enforce **entitlement guard + permission guard** on every API route (`@RequireFeature(...)` + `@RequirePermissions(...)`).

### C. Web App Architecture (`apps/web`)
- **Onboarding choice:** After signup, ask one clear question: *"How do you work?"* → **Solo Freelancer** or **Agency / Team** (creates org with matching `workspaceType`, plan, and role template; users can always hold multiple workspaces!).
- **Dual Shell Navigation:** Split [AppShell.tsx](file:///x:/Codes/Projects/ScaleOn_OS_management_software/apps/web/src/components/AppShell.tsx) config into `FREELANCER_NAV` and `AGENCY_NAV`, selected by `activeOrg.workspaceType` and filtered by `hasFeature(...)` + `can(...)`.
- **Shared Feature Components, Tailored Density:** Both panels share underlying components (e.g., `InvoiceEditor`, `ProposalBuilder`, `ProjectBoard`, `TimeTracker`, `ClientView`) with a `density="solo" | "agency"` prop so code isn't duplicated while UX stays genuinely tailored.
- **Separate Route Group for Client Portal:** `apps/web/src/app/(portal)/portal/[slug]/...` with strict magic-link/client session isolation (never shares internal `AppShell`).
- **Workspace Switcher:** Shows badge (`Solo` vs `Agency`) per workspace.
- **Upgrade Flow (`/settings/upgrade`):** Freelancer clicks *"Upgrade to Agency"* (or hits *"Invite Team Member"* limit) → preview unlocked modules → confirm plan/entitlements → flips `workspaceType` to `'agency'`, clones agency role templates, preserves 100% of existing data, writes audit event.
- **Downgrade Safety:** Agency → Freelancer never deletes data; blocks downgrade while > 1 active internal member (or guides archiving/removing extras), then locks agency-only modules read-only rather than purging history.

### D. Backend Worker & Event Bus (`apps/worker`)
Upgrade [apps/worker/src/main.ts](file:///x:/Codes/Projects/ScaleOn_OS_management_software/apps/worker/src/main.ts) from the `system.ping` stub to real queues backed by the existing `OutboxEvent` table:
- `outbox.dispatcher` — polls `FOR UPDATE SKIP LOCKED` → enqueues domain events idempotently.
- `finance.reminders` — smart pre-due & overdue invoice chasing (Freelancer + Agency).
- `finance.recurring` — auto-generate recurring invoices, retainer resets & over-service alerts.
- `delivery.sla_watch` — flags approaching SLA breaches & retainer 80%/100% burn warnings.
- `documents.pdf` — HTML → PDF rendering for proposals, contracts, GST invoices, certificates.
- `ai.jobs` — async contract risk scan, meeting transcript → task extraction, report digests.

---

## 7. Phased Rollout Roadmap

Each phase starts only when the previous exit criteria pass. Add dates after sizing the work against your team.

| Phase | Deliverables | Exit criteria |
| --- | --- | --- |
| **0. Baseline** | Back up the repo; review and commit the 76 changes on a branch; check `.tmp-*` contents before deleting; green `pnpm check`; CI; `workspaceType`, feature keys, `@RequireFeature`, `solo_freelancer`; test a backup restore | Green CI, tenant-isolation tests pass |
| **0.5. Validate** | Interview 10–15 freelancers and 3–5 agencies; click-through prototype; test pricing; recruit beta users and a CA | Core loop and willingness to pay confirmed |
| **1. Sales core + shell** | Clients, leads, services, proposals, contracts APIs; onboarding choice; both nav shells; file storage; transactional email (SPF/DKIM/DMARC); PDF rendering; worker + outbox | Proposal can be created, sent and versioned |
| **2. Release 1: money loop** | Secure client link (view, accept, sign); deposit; simple projects and tasks; timer; change request; GST/non-GST invoices, receipt vouchers, credit notes; manual TDS entry; reminders; CSV import/export; privacy basics | Lead → Proposal → Signature → Deposit → Work → Change Request → Invoice → Payment works for 5 beta users, tax outputs CA-checked |
| **3. Release 2 + paid launch** | Booking, intake forms, recurring invoices, retainers, expenses and receipts, tax set-aside, TDS reconciliation, multi-currency; **ScaleOn subscription billing and plan limits**; upgrade/downgrade flow | Paying users; upgrade loses no data |
| **4. Agency core** | CRM, handoff, delivery, timesheet approvals, basic finance, live margin; then retainers/SLA and capacity planner | 2–3 pilot agencies run a full month; margins match test data |
| **5. Portal + HR** | White-label portal, SPOC, proofing, custom domains; HR, attendance, recruitment UI | Cross-client access tests pass |
| **6. AI + suite** | Contract risk flags, proposal drafts, scope detector; then voice, chat/KB, marketing, workflow builder | Human confirmation on all writes; per-plan usage caps; prompt-injection tests pass |

Agency HR, marketing and chat are deliberately late: they are large and do not prove the core revenue loop.

---

## 8. Compliance, Security & Operations

**Privacy (DPDP):** the main duties under the DPDP Act and Rules apply from **13 May 2027**. Build before then: notice and consent, data map, access/correction/erasure requests, retention rules (balanced against tax record-keeping), breach detection and reporting, processor agreements (including any AI provider), and extra care for minors' data (interns).

**GST:** e-invoicing (IRN) applies once aggregate turnover has exceeded ₹5 crore in any year since 2017-18, and a 30-day reporting limit applies from ₹10 crore. Agency customers may cross this, so ship it before selling to them. Exporters need a fresh LUT each financial year.

**Income tax:** presumptive limits for professionals are reported as ₹50 lakh, or ₹75 lakh with cash receipts within 5%. Not every freelancer type is an eligible profession, so never apply it automatically.

**Security:** MFA; rate limits on public forms and links; upload type/size checks and malware scanning; encrypted secrets and sensitive fields; automated cross-tenant and cross-client tests on every release.

**Operations:** staging environment; error tracking and alerts; daily backups with scheduled restore tests; defined recovery targets; support channel and incident runbook.

**Mobile:** make timer, approvals, invoices and reminders work well on phones (PWA first). Add WhatsApp reminders after email, with opt-in.

---

## 9. Success Metrics

- Signup → first proposal sent (activation)
- Proposal → signed → paid conversion
- Median days to payment and overdue amount
- Weekly active workspaces and 3-month retention
- Free → paid and Freelancer → Agency upgrades
- Tax-calculation errors reported (target: zero)

---

## 10. Risks & Safeguards


- **Feature sprawl / bloated Freelancer UI:** Guard strictly with `FREELANCER_NAV` allowlist and hide unused fields inside shared components (`density="solo"`). Test onboarding with zero guidance.
- **Tax / compliance liability:** Present GST, TDS, and presumptive-tax figures as **operational calculations & CA-ready exports** — not statutory filing guarantees. Allow user-editable tax rates/SAC codes and recommend CA verification.
- **Cross-panel entitlement leaks:** Every API endpoint requires *both* `@RequirePermissions` and `@RequireFeature`; never rely on hiding sidebar links alone.
- **AI safety & hallucinations:** Keep existing ScaleOn OS rule — AI tools execute under the caller's exact `TenantContext`, RBAC permissions, audit log, and require explicit human confirmation before sending emails, issuing invoices, or altering contracts.
- **Migration safety:** Keep every Prisma schema change additive/expand-only; default `workspaceType = 'agency'` for existing orgs so nothing breaks.

---

## 11. Recommended Decisions (confirm or change)

| Question | Recommendation |
| --- | --- |
| Market | India-first, with multi-currency invoicing; other tax regimes later |
| Freelancer seats | 1 owner + up to 2 project-only guests |
| Portal domains | Path-based links first; custom domains in Phase 5 |
| AI runtime | Provider-agnostic adapter; start with a managed API, add Ollama later |
| First panel | Freelancer first, on shared Sales APIs that Agency reuses |
| Uncommitted changes | Back up, review, then commit in logical groups |

**Still needed from you:** team size, target launch date, budget, and whether anyone is using the product today.

---

## 12. Owner Console (Super Admin)

**Access**
- A separate app and domain with its own login. It is not a role inside customer workspaces.
- No signup or invite screen. The single owner account is created from a server command.
- Passkeys on two hardware security keys (one stored as backup). No SMS login.
- Behind a zero-trust gateway or VPN; short sessions; re-verify before risky actions; alert on every login.
- Offline recovery codes kept somewhere safe.
- The same protection on hosting, database, domain, code repository and email accounts, since any of them can bypass the console.

**Feature control**
- Every feature has a key and is checked by the API, not only hidden in the UI.
- Controls: global on/off (kill switch), per plan, per workspace, usage limits, gradual rollout.
- Priority: global off > workspace override > plan > default.
- Turning a feature off hides or locks it; it never deletes data.

**Also in the console:** plans and pricing, subscriptions, suspend/restore a workspace, usage and system health, announcements.

**Customer privacy:** the console shows account and usage data, not customer content. Support access needs the customer's approval, expires automatically and is logged where the customer can see it.

**Audit:** every owner action goes to an append-only log stored outside the application.

## 13. Security Standard

| Area | Requirement |
| --- | --- |
| Login | MFA on by default, passkeys, session list and revoke, SSO for agencies |
| Tenant isolation | Forced RLS plus automated cross-tenant tests on every release |
| Data | Encrypted in transit, at rest and in backups; extra field encryption for sensitive data |
| AI | No training on customer data; same permissions as the user |
| Development | Code review, dependency and secret scanning, no production data in testing |
| Verification | OWASP ASVS Level 2 (Level 3 for the Owner Console); independent penetration test before paid launch and yearly |
| Later | Bug bounty, SOC 2 / ISO 27001, customer-managed keys |

**Build order:** feature flags, Owner Console login and audit log in Phase 0–1; billing controls in Phase 3; security tests from Phase 0 onwards.

**Marketing rule:** do not claim "more secure than Slack" or "unhackable". State the controls and audits you can prove.
