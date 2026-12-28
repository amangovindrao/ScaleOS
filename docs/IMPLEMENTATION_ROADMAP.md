# Implementation Roadmap

This foundation (setup phase) is complete. Work continues in **five implementation prompts**, each delivered as reversible increments. All 38 modules from `docs/MODULE_INVENTORY.md` are mapped below.

## 0. Foundation delivered (this setup)

Monorepo (pnpm), NestJS API shell (health/readiness/system info, error envelope, request id, validation pipe, security headers, rate limiting), Next.js web shell (design tokens + live system status page), BullMQ worker bootstrap, shared packages (permissions catalog + 9 org role templates + 3 platform roles, validation, types, shared errors, UI tokens/primitives), Prisma multi-file schema for all foundational entities, SQL migration with forced RLS + audit immutability trigger, idempotent seed, database tenant helpers (`withTenant`, `withPlatformAccess`), tenant isolation tests, Docker Compose + Dockerfiles + CI, documentation and 13 ADRs.

**Foundation exit criteria (verified in this setup):** `pnpm check` green; migration + seed applied to PostgreSQL 18; RLS isolation tests pass; API `/healthz`, `/readyz`, `/api/v1/system/info` verified; web page renders live status.

## 1. Phase P1 — Identity, Tenancy, Settings & Platform Core

**Goal:** a user can register, verify email, sign in, create/join an organization, switch tenants, manage members/roles, and every request is tenant-scoped and permission-checked. Platform admins can manage tenants.

| Modules | M36 Organization Administration, M35 Subscription/Entitlements (catalog + default plan, manual billing), M37 Audit & Security (viewer, sessions), M28 Notifications (in-app core), M12 Files (storage adapter + upload/download) | 
| --- | --- |

**Increments:**
1. **Spike (riskiest assumption first):** one vertical slice — cookie session → `TenantContext` → `@RequirePermission` guard → `withTenant` → API response, proven with an integration test and browser check through the Next.js `/api` rewrite. 1–2 days; if the proxy/cookie/guard chain fails, adjust ADR-003/007 before building on it.
2. Auth module (register, verify, login, logout, forgot/reset, session validation, lockout, CSRF, audit). Tests per `docs/AUTHENTICATION.md` §10.
3. Organizations: create org (clone role templates, default settings, trial subscription/entitlements), slug rules, switch organization, invitations, memberships lifecycle, last-owner guard.
4. RBAC admin API: roles CRUD (system roles immutable, custom roles), permission list, role assignment; permission resolver + cache invalidation.
5. Settings, departments, teams, branding upload (files module), audit viewer, security center (active sessions, revoke).
6. Platform console: tenant list/create/suspend/reactivate, platform settings (product name, support email), support access with audit; plan catalog + entitlement resolution.
7. Web app shell: auth pages, onboarding, workspace layout with org switcher, settings pages, permission-aware nav, light/dark tokens. Notifications bell + list.

**Exit criteria:** all P1 tests (unit/integration/E2E smoke) green; a second tenant cannot read first tenant data through any P1 endpoint (IDOR suite); `docs/AUTHENTICATION.md` tests implemented; seed creates only system data; `pnpm check` green; UI verified at 390 px and 1280 px.

**Rollback:** each increment is additive; feature routes can be disabled by reverting the commit; migrations are expand-only.

## 2. Phase P2 — CRM & Sales + Client & Delivery

**Modules:** M01 Leads, M02 Contacts & Companies, M03 Deals, M04 Quotations, M05 Activities, M06 Meetings, M07 Client Portal, M08 Onboarding, M09 Projects, M10 Tasks, M11 Time Tracking, M13 Approvals. (M12 Files extended with entity links.)

**Increments:**
1. CRM core: companies, contacts, leads (capture, status lifecycle, conversion transaction), pipelines/deals, activities, meetings.
2. Quotations: line-item math helper (decimal), versions, approval request via M13, PDF generation deferred to M33 (printable HTML view first).
3. Delivery core: projects, milestones, members, tasks (subtasks, dependencies), time tracking (one-running-timer constraint, approval).
4. Onboarding templates/runs + approvals engine generalized.
5. Client portal: invitations for client contacts, portal-scoped routes, comments, approval responses, file sharing.
6. Web UI for CRM and delivery with list/detail/board views, loading/empty/error states; permission-aware actions.

**Exit criteria:** module test requirements in `docs/modules/01` and `02` satisfied; client A vs client B isolation tests; event catalog entries emitted through outbox; E2E: lead → deal → project → task → time.

**Rollback:** domain tables added by new migrations; UI routes behind workspace nav can be hidden; no changes to P1 contracts.

## 3. Phase P3 — Marketing & Growth + Communication & Collaboration

**Modules:** M14 Campaigns, M15 Content, M16 Social, M17 Email/SMS, M18 Landing Pages/Forms, M27 Chat, M32 Calendar, M34 Knowledge Base, M33 Document Generation (PDF engine for quotations/invoices).

**Increments:**
1. Email capability adapter (SMTP/Nodemailer) + notification emails; templates with escaping tests.
2. Calendar core (events, recurrence expansion, ICS feed, reminders) + meetings sync.
3. Knowledge base (spaces, pages, versions, sanitization, search) and internal chat (REST first, WebSocket real-time with cursor catch-up).
4. Marketing core: campaigns, content workflow, landing pages/forms (public endpoints with rate limit + spam protection), email audiences/campaigns (batched queue), social scheduling via connectors.
5. Document generation worker (HTML→PDF), templates for quotations/invoices.

**Exit criteria:** consent/unsubscribe and XSS suites pass; public form abuse limits verified; queue integration tests (with Valkey/Redis) pass; real-time reconnect tests pass; UI verified.

## 4. Phase P4 — HR, Finance, Analytics & Automation

**Modules:** M19 Employees, M20 Attendance, M21 Leave, M22 Recruitment, M23 Invoices, M24 Payments, M25 Expenses, M26 Budgets/Profitability, M29 Reporting/BI, M30 Workflow Builder, M31 Integrations (calendar + connector framework), M35 billing provider integration (optional).

**Increments:**
1. Finance ledger foundations: money helper, invoice numbering sequence (row-locked), invoice state machine, payments/allocation/reversal, expenses + approval, PDF via M33, overdue job + reminders.
2. HR: employees, attendance shift math, leave ledger/accrual job, recruitment pipeline (+ public careers apply).
3. Budgets & profitability read models + reconciliation job.
4. Analytics metric registry, dashboards, scheduled reports, exports.
5. Automation: workflow schema, predicate evaluator, action registry, run engine with loop guards, webhook triggers/actions (SSRF guard), run history. Integration connector framework + calendar sync.
6. Web UI for finance, HR, analytics, automation builder.

**Exit criteria:** money math + concurrency numbering tests; leave ledger invariant; workflow loop/predicate safety; metric golden-dataset tests; all module testing requirements from `docs/modules/04`–`08`.

## 5. Phase P5 — AI Assistant & Voice, Integrations Expansion, Hardening

**Modules:** M38 AI Assistant & Voice; expansion of M31 (payments gateway, messaging, webhooks); M35 provider billing; M37 retention/purge jobs.

**Increments:**
1. AI runtime adapters (Ollama/OpenAI-compatible) + orchestrator + tool registry with the first 10 tools (read + confirmed writes); text chat endpoint + audit; evals with golden prompts; prompt-injection regression suite.
2. Voice gateway `/ws/voice` with STT/TTS adapters, barge-in state machine, push-to-talk UI; load/entitlement limits.
3. Knowledge retrieval tool (KB search) with citations.
4. Integrations expansion (payment gateway webhooks, outbound webhooks), provider billing or manual billing workflow.
5. Hardening: penetration-test checklist (`docs/SECURITY_POLICY.md` §12), load test against SLOs (p95 < 300 ms CRUD), backup restore drill, metrics/alerts, accessibility audit.

**Exit criteria:** every tool permission-checked + audited; no unconfirmed write in injection fixtures; voice interruption tests; SLO measurements recorded; restore drill documented.

## 6. Complete module → phase matrix

| Phase | Module IDs | Count |
| --- | --- | --- |
| P1 | M12 (core), M28 (core), M35 (core), M36, M37 | 5 (with 3 extended later) |
| P2 | M01, M02, M03, M04, M05, M06, M07, M08, M09, M10, M11, M13 | 12 |
| P3 | M12 (links), M14, M15, M16, M17, M18, M27, M28 (email/RT), M32, M33, M34 | 11 (3 extended) |
| P4 | M19, M20, M21, M22, M23, M24, M25, M26, M29, M30, M31 (framework) | 11 |
| P5 | M31 (expansion), M35 (billing provider), M38 | 3 (2 extended) |
| **All** | **M01–M38** | **38 unique** |

Unique module ownership: P1 owns M12/M28/M35 core; P2 owns M01–M11, M13; P3 owns M14–M18, M27, M32–M34; P4 owns M19–M26, M29–M31; P5 owns M38 and extends M31/M35.

## 7. Risk register

| Risk | Likelihood | Impact | Mitigation / proof |
| --- | --- | --- | --- |
| Tenant leak through a missed filter | Medium | Critical | Forced RLS + `withTenant` only path + mandatory isolation tests per endpoint; IDOR E2E probes |
| Prisma interactive transactions + `set_config` misuse (pooling/connection leaks) | Medium | High | Helper encapsulates transactions; short tx rule; integration tests on real Postgres; PgBouncer transaction mode documented |
| Permission model too coarse/fine for real agency workflows | Medium | Medium | Role templates tested; custom roles from P1; assignments scoped; evaluator isolated so changes are local |
| Next.js proxy + cookie/CSRF chain issues | Medium | Medium | **Riskiest assumption — spike in P1 increment 1 before further auth work** |
| Email deliverability/provider dependence | Medium | Medium | SMTP adapter + console dev fallback; provider optional |
| Accounting/tax correctness (GST etc.) | Medium | High | Tax rates are user-entered data; totals display; no statutory filing claims; tests on rounding; accountant review before finance GA |
| AI hallucination or unsafe tool execution | High | High | Tool-grounded answers, permission checks, confirmation gates, audit, injection fixtures; AI optional for core |
| Voice latency/quality on modest hardware | Medium | Medium | Small local models, streaming, sentence-level TTS, text fallback, LiveKit upgrade path |
| Open-source licence drift (Redis/MinIO etc.) | Low | Medium | Register + policy; Valkey chosen; re-verify before adoption |
| Windows dev environment vs Linux CI drift (path/case/line endings) | Medium | Low | `.gitattributes` LF, no shell-specific npm scripts, CI parity, case-correct imports |
| Queue outage | Low | Medium | Outbox retains events; API degrades gracefully; `/readyz` exposes status |
| Scope creep across 38 modules | High | High | Phased plan; each phase ships working increments with exit criteria; no module starts before foundations it depends on |

## 8. Delivery rules for every phase

- Start each phase with the riskiest unknown as a 1–2 day spike; record outcome in the phase notes.
- Each increment must leave `main` green (`pnpm check`) and deployable.
- New decisions → ADR; new modules → spec + permissions + events + migration + tests in the same PR.
- Measure: phase exit demo at 390 px and 1280 px, curl example per new endpoint, real DB integration tests, and no regressions in earlier isolation suites.

## Prompt 1 delivered (Platform Core)

- [x] Registration, login, logout, logout-all, session list/revoke, password change, forgot/reset password (email delivery external; `AUTH_DEV_RETURN_TOKENS` for local flows), account lockout, rate limits, audit events.
- [x] User profile: name, email, phone, time zone, language, profile photo (data URL), account status.
- [x] Organizations: create, list, current profile, settings (general, localization, branding, team defaults, security, notifications), dashboard counts, audit/security logs, switch organization, suspend (platform).
- [x] Members: list, detail, role change, department/team assignment, suspend/reactivate, remove, last-owner protection.
- [x] Invitations: create, list, resend, revoke, public validate + accept, expiry, single use, email-bound.
- [x] RBAC: permission catalog from `@scaleon/permissions`, custom roles CRUD, protected system roles, privilege-escalation guard, backend guard on every route, permission-filtered navigation.
- [x] Departments and teams: CRUD, archive (soft delete), members, leads/managers, visibility/objectives.
- [x] Platform Super Admin layer: overview, organization list/detail/suspend/activate, users, audit logs, plans, subscriptions; bootstrap CLI `pnpm platform:bootstrap`.
- [x] SaaS foundations: plans, features, plan features, organization subscriptions (status/trial/renewal/billing reference), entitlements endpoint; no payment gateway.
- [x] Integrations settings foundations: configuration records with status and credentials reference; no provider is shown connected unless verified.
- [x] Web UI (Next.js, light default, dark optional): auth pages, app shell with responsive sidebar, dashboards, members, roles, departments, teams, settings, profile, platform admin.
- [x] Tests written: `apps/api/test/password-policy.test.ts`, `apps/api/test/platform-core.e2e.test.ts`.

Verification note: lint, typecheck, unit/e2e tests and production build still need to be run in an environment where the toolchain is permitted; see the handoff summary for the commands.

## Next: Prompt 2 (CRM & clients)

Lead generation, outreach, follow-up, sales pipeline, proposals, contracts and client management, built on the organization, RBAC, audit and subscription foundations above.
