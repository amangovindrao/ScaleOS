# Module Specifications — Automation & Platform

Domain codes: `automation`, `integrations`, `documents`, `billing`, `platform`. Delivery phases: **P1** (M35, M36, M37 foundations), **P3** (M33, M36), **P4** (M30, M31), **P5** (M35 billing provider, M31 expansion).

---

### M30 — Automation & Workflow Builder (`automation.workflows`)

- **Purpose:** Let agencies automate repetitive cross-module processes without code.
- **Target users:** Agency owner, operations manager, administrators.
- **Core features:**
  - Trigger types: event trigger (allowlisted event types, e.g. `crm.deal.won`), schedule trigger (cron in org timezone), manual trigger, webhook trigger (org-scoped secret).
  - Conditions: safe JSON-logic-style predicate tree over event payload (no code evaluation).
  - Actions: create/update record (via the owning module's permission-checked service as system actor with workflow creator's authority snapshot), send notification, send email template, create task, assign user, wait/delay, webhook call (outbound HTTP with SSRF guard), run AI step (typed prompt, optional).
  - Versioned workflows: draft → published; each workflow run stores the workflow version it executed.
  - Run history with step-level status, inputs/outputs (redacted), retries, manual retry/cancel, loop guard (max steps, max actions per run, recursion depth via `correlation_id`).
  - Entitlement gating: max active workflows / runs per month by plan (M35).
- **Data owned (logical):** `workflows`, `workflow_versions`, `workflow_triggers`, `workflow_runs`, `workflow_run_steps`, `workflow_webhook_secrets`.
- **Data consumed:** event subscriptions (outbox), module services via action registry, users (M36), email adapter.
- **API boundary:** `/api/v1/automation/workflows` CRUD, `/publish`, `/runs`, `/automation/webhooks/:workflowId/:secretPath`.
- **Permissions:** `automation.workflows.{read,create,update,delete}` (running manual workflows requires `update`).
- **Events published:** `automation.workflow.published`, `automation.workflow_run.started`, `automation.workflow_run.completed`, `automation.workflow_run.failed` (v1).
- **Events consumed:** allowlisted domain events (each trigger subscribes); action execution emits the resulting domain events normally.
- **Dependencies:** M28, M17 (provider), M31, M38 (AI step), M36, worker.
- **Failure cases:** infinite loop (workflow A triggers B triggers A) → correlation depth cap and same-workflow re-entry throttle; action fails transiently → exponential backoff retries then run `failed` with step detail; deleted referenced record → action fails with clear error; workflow updated while running → running instance finishes its stored version; disabled workflow ignores triggers.
- **Testing requirements:** predicate evaluator safety, loop/depth guards, action permission enforcement, version pinning, retry/backoff, webhook secret verification, RLS.

---

### M31 — Third-Party Integration Management (`integrations.connections`)

- **Purpose:** One governed place to connect external services, store credentials securely and sync data.
- **Target users:** Organization administrators (connect/manage), all users (use connected features).
- **Core features:**
  - Connector registry in code (manifest: key, name, auth type OAuth2/API key/webhook, scopes, capabilities: `email`, `calendar`, `payments`, `social`, `storage`, `crm_import`).
  - Connection lifecycle: connect (OAuth redirect + state/PKCE or API key form), test connection, refresh tokens (encrypted at rest with envelope encryption using app key), disconnect (revoke + purge secrets), `error` state with actionable message.
  - Secret handling: raw credentials never returned by API (masked hint only), stored encrypted or referenced from `secret_ref`, excluded from logs/audit payloads.
  - Inbound webhooks per connection/provider with signature verification, replay protection (timestamp + event id dedupe) and raw-payload audit metadata.
  - Sync jobs with cursor/checkpoint, rate-limit aware backoff, conflict policy, per-connection sync history.
  - Initial connectors: SMTP/email (foundational), calendar (CalDAV/Google/Microsoft — P4/P5), payment gateway (P5), social platforms (P3/P5), accounting export (CSV) etc.
- **Data owned (logical):** `integration_connections`, `integration_connection_events`, `integration_sync_runs`, `integration_webhook_events`, `integration_provider_configs` (platform-level keys where the platform provides a shared OAuth app).
- **Data consumed:** users (M36), entitlements (M35), worker.
- **API boundary:** `/api/v1/integrations/connectors`, `/integrations/connections` CRUD, `POST /integrations/connections/:id/test`, `POST /api/v1/webhooks/integrations/:providerKey` (public, signature verified).
- **Permissions:** `integrations.connections.{read,create,update,delete}`.
- **Events published:** `integrations.connection.connected`, `integrations.connection.disconnected`, `integrations.connection.error`, `integrations.sync.completed`, `integrations.sync.failed` (v1).
- **Events consumed:** `platform.tenant.suspended` (pause sync), scheduled sync triggers.
- **Dependencies:** worker, M28, M35, secret encryption service.
- **Failure cases:** OAuth state mismatch/replay → reject; expired refresh token → connection `error` + notify admin; provider rate limit 429 → backoff and resume from checkpoint; webhook signature invalid → 401 without processing; duplicate webhook delivery → dedupe table; disconnect while sync running → cancel job safely; SSRF on custom webhook URLs → deny private/link-local IP ranges.
- **Testing requirements:** connector contract tests with mock providers, webhook signature/replay tests, token encryption round-trip (never plaintext), secret masking in responses/logs, SSRF guard, RLS (connections isolated per org).

---

### M33 — Document Management & Generation (`documents`)

- **Purpose:** Generate branded PDFs/documents from templates (quotations, invoices, proposals, offer letters, experience letters) and manage organizational documents.
- **Target users:** Finance, sales, HR, admins.
- **Core features:** Template registry per organization with safe variable placeholders (no arbitrary code), HTML→PDF rendering in worker (headless browser or a lightweight HTML-to-PDF engine — chosen in P3 with license/size review), logo/branding from org settings, numbering, generated document stored via files (M12) with signed URL, regeneration creates new version, generated-document metadata link to source entity.
- **Data owned (logical):** `document_templates`, `generated_documents`.
- **Data consumed:** entities via explicit context builders (M04, M23, M22, M19), org settings/branding (M36), files (M12).
- **API boundary:** `/api/v1/documents/templates`, `/documents/generate`, `/documents/:id`.
- **Permissions:** `documents.{read,create,update,delete}` (generation from a module also requires that module's read permission).
- **Events published:** `documents.document.generated` (v1).
- **Events consumed:** none mandatory; optional auto-generation from module events later.
- **Dependencies:** worker, M12, M36, M04, M23, M22, M19.
- **Failure cases:** render timeout/crash → job failure with retry, no partial `ready` file; template variable missing → render with explicit error or blank per template strictness setting; XSS in HTML template → restricted template editor (allowlisted placeholders + sanitized rich blocks); font missing in container → fonts bundled in worker image.
- **Testing requirements:** placeholder rendering + escaping (injection via user fields), snapshot tests of rendered HTML, worker job idempotency, tenant access to generated docs, RLS.

---

### M35 — SaaS Subscription, Billing & Plan Management (`billing.subscription`)

- **Purpose:** Manage ScaleOn OS's own plans, feature entitlements and subscription state for each tenant (platform-level billing, separate from tenant's client invoices in M23).
- **Target users:** Platform billing/super admin (manage), organization owner (view plan, limits, invoices of ScaleOn), support.
- **Core features:** Plan catalog (name, price, currency, billing interval, included seats, limits, features), per-org subscription (trial, active, past_due, cancelled, suspended), feature entitlements resolution (plan defaults + per-org overrides + expiry), usage metering (seats, storage, AI minutes, workflow runs) with soft/hard limits, trial management, grace periods, dunning state automation, payment-gateway integration in P5 (or manual invoicing/offline billing first since no paid dependency is required).
- **Data owned (logical):** `plans`, `plan_features`, `subscriptions`, `subscription_events`, `features` (feature catalog), `organization_feature_entitlements`, `usage_records`, `usage_counters`.
- **Data consumed:** organizations (M36), payment gateway connector (M31, optional).
- **API boundary:** `/api/v1/billing/plan` (org view), `/api/v1/platform/plans`, `/api/v1/platform/subscriptions` (platform admin).
- **Permissions:** `billing.subscription.{read,manage}` (platform scope: `platform.plans.manage`).
- **Events published:** `billing.subscription.changed`, `billing.entitlement.changed`, `billing.trial.expiring`, `billing.usage.limit_reached` (v1).
- **Events consumed:** `platform.tenant.created` (create trial subscription and default entitlements), payment gateway webhooks.
- **Dependencies:** M36, M31 (optional), M28, worker (trial expiry, dunning checks).
- **Failure cases:** suspended tenant → org members blocked from login/API with clear billing message (data preserved, read-only grace or full block by policy); grace period expiry → suspend via job; downgrade below current usage → existing data preserved, new creation blocked until within limits; missing entitlement row → default deny for gated features (features catalog `default_enabled` applies when no subscription exists only for free plan).
- **Testing requirements:** entitlement resolution precedence (override > plan > default), limit enforcement math, suspension/grace state machine, platform-vs-org authorization separation, RLS (orgs can only read their own subscription), seed test.

---

### M36 — Organization Administration (`platform.*`)

- **Purpose:** Administer the organization, its members, roles, invitations and settings.
- **Target users:** Organization owner, agency administrator, platform admin (tenant lifecycle).
- **Core features:**
  - Organization profile & settings: name, slug, timezone, locale, currency, fiscal year start, working hours, branding (logo file + colours), notification defaults, security policies (session timeout, password policy toggle within safe minimums, allowed email domains optional).
  - Members: invite by email (tokenized, expiring, single-use), accept invitation, change role assignments, suspend/reactivate, remove (with ownership-transfer safeguard: last owner cannot be removed), list with filters.
  - Roles & assignments: built-in role templates cloned per organization; custom roles with permission selection UI; scoped assignments (organization/department/team); role-permission preview ("what can this role do").
  - Departments & teams management; membership linking.
  - Platform administration (separate surface): tenant list/create/suspend/reactivate, plan assignment, support access (impeached/time-boxed, fully audited), platform settings (product name, support email, defaults, feature flags).
- **Data owned (logical):** `organizations`, `organization_settings`, `organization_memberships`, `organization_invitations`, `departments`, `teams`, `team_members`, `roles`, `role_permissions`, `user_role_assignments`, `platform_settings`, `platform_roles`.
- **Data consumed:** users (identity), files (M12 branding logo), features (M35).
- **API boundary:** `/api/v1/organization`, `/organization/members`, `/organization/invitations`, `/organization/roles`, `/organization/departments`, `/organization/teams`, `/api/v1/platform/*`.
- **Permissions:** `platform.organization.{read,manage}`, `platform.members.{read,create,update,delete}`, `platform.roles.{read,manage}`, platform scope `platform.tenants.{read,manage}`, `platform.platform_settings.manage`.
- **Events published:** `platform.member.invited`, `platform.member.joined`, `platform.member.removed`, `platform.role.changed`, `platform.organization.settings_updated`, `platform.tenant.created`, `platform.tenant.suspended` (v1).
- **Events consumed:** `billing.subscription.changed` (restrictions display).
- **Dependencies:** identity (users/sessions), M35, M28, M12, M37.
- **Failure cases:** removing last owner → 409; invitation to existing member → 409; invitation email failure → invitation row retained `pending` with resend; slug collision → 409 with suggestion; platform support access must never silently bypass without audit; role change takes effect on next request via permission cache invalidation (or short TTL).
- **Testing requirements:** RBAC assignment matrix, last-owner guard, invitation token single-use/expiry, duplicate membership prevention, slug uniqueness (incl. soft-deleted handling), platform vs org authorization, RLS (platform tables bypassed only via platform helper).

---

### M37 — Audit Logs & Security (`platform.audit`, `platform.security`)

- **Purpose:** Provide an immutable record of sensitive activity and controls to investigate and secure accounts.
- **Target users:** Organization owner/admin, platform admins, security reviewers.
- **Core features:**
  - Append-only audit log viewer with filters (actor, action, resource, date range, IP), detail view with before/after diff, export (CSV) for compliance.
  - Audited action categories: authentication (login success/failure, logout, password change/reset, MFA later), session revoke, membership/role/permission changes, org settings changes, financial mutations (invoice issue/void, payment record/reverse, expense approve), data exports, file deletes, integration connect/disconnect, platform admin/support access, AI tool executions with side effects.
  - Security center: active sessions list per user (device/IP/last active), revoke single/all sessions, forced logout on password change, login history for self, failed-login throttling/lockout info.
  - Retention: configurable retention with archival/export before purge (default 365 days, plan-dependent); immutability enforced at DB level.
- **Data owned (logical):** `audit_events` (global foundation table), `security_events` derived views, session management references `sessions`.
- **Data consumed:** audit events emitted by all modules; users/memberships (M36).
- **API boundary:** `/api/v1/audit-events`, `/api/v1/audit-events/export`, `/api/v1/security/sessions`, `/api/v1/security/sessions/:id/revoke`, `/api/v1/platform/audit-events`.
- **Permissions:** `platform.audit.{read,export}`, `platform.security.manage`; platform scope `platform.audit.read`.
- **Events published:** none (security auditing is synchronous in-transaction); emits `platform.security.session_revoked` optionally.
- **Events consumed:** none.
- **Dependencies:** all modules emit via shared `AuditService`; M36.
- **Failure cases:** audit write failure in a sensitive transaction → transaction fails (fail-closed for financial/security actions); audit rows cannot be updated/deleted (DB trigger raises error); export of large range → async job + signed file; org user tries to read platform audit → 403; PII minimization in before/after snapshots (redact secrets/password hashes/tokens).
- **Testing requirements:** immutability trigger test, redaction test (no secrets in audit payloads), permission tests, order/pagination stability, cross-tenant isolation, export job.
