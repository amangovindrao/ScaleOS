# Master Product Requirements Document (PRD)

Product: **ScaleOn OS** — multi-tenant agency operating system and SaaS platform.
Status: Foundation baseline. This PRD defines scope and quality bars; module-level detail lives in `docs/modules/` and `docs/MODULE_INVENTORY.md`.

## 1. Problem statement

Agencies run on fragmented tools. Leadership lacks a single source of truth, staff duplicate data entry across CRM, project, marketing, HR and finance tools, clients lack scoped visibility, and mobile leaders cannot query or act on operations hands-free. ScaleOn OS unifies these functions in one permission-aware, multi-tenant platform with a voice-first AI assistant.

## 2. Goals

- One organization-scoped workspace covering 38 functional modules grouped in 9 domains.
- Strict tenant isolation and granular RBAC on every API, UI action and AI tool.
- Event-driven integration between modules (no cross-module table coupling).
- Voice-first AI assistant that can read and safely act on authorised data.
- Free-first, open-source-run-able stack; self-hostable; no forced paid dependency.
- Light, extremely simple UI; accessible (WCAG 2.2 AA) and fast.

## 3. Non-goals (v1)

- Statutory tax filing / licensed accounting engine.
- Native video conferencing or a full marketing email delivery infrastructure (providers are integrated).
- Public app marketplace.
- On-premise enterprise SSO beyond OIDC/OAuth providers in later phases (SAML is a future enterprise extension).

## 4. Users and personas

| Persona | Organization role (examples) | Needs |
| --- | --- | --- |
| Agency Owner / Founder | Organization Owner | Full visibility, billing/plan, org settings, reports |
| Agency Administrator | Agency Administrator | User management, settings, integrations, audit |
| Operations Manager | Operations Manager | Cross-department processes, automation, reporting |
| Sales / CRM Manager | Sales Manager | Leads, pipeline, quotations, forecasts |
| Account / Client Manager | Account Manager | Client relationships, projects, approvals |
| Project Manager | Project Manager | Projects, tasks, time, delivery |
| Team Member | Employee | Assigned tasks, time tracking, leave, chat |
| HR / Finance Admin | HR/Finance Administrator | Employees, attendance, leave, payroll prep, invoices, expenses |
| Client / External Collaborator | Client Collaborator (membership type `client`) | Scoped portal: projects, files, approvals, invoices |
| Platform staff | Platform Super Admin / Support / Billing (platform scope) | Tenant lifecycle, entitlements, support, platform audit |

## 5. Functional requirements by domain

All 38 modules and their detailed requirements are specified in `docs/modules/`:

| Domain | Modules | Spec file |
| --- | --- | --- |
| CRM & Sales | 6 | `docs/modules/01-crm-and-sales.md` |
| Client & Delivery | 7 | `docs/modules/02-client-and-delivery.md` |
| Marketing & Growth | 5 | `docs/modules/03-marketing-and-growth.md` |
| HR & Workforce | 4 | `docs/modules/04-hr-and-workforce.md` |
| Finance | 4 | `docs/modules/05-finance.md` |
| Communication & Collaboration | 4 | `docs/modules/06-communication-and-collaboration.md` |
| Analytics | 1 | `docs/modules/07-analytics.md` |
| Automation & Platform | 6 | `docs/modules/08-automation-and-platform.md` |
| AI & Voice | 1 | `docs/modules/09-ai-and-voice.md` |

## 6. Cross-cutting requirements

### 6.1 Multi-tenancy
- Every tenant-owned row has `organization_id`. Access is impossible without an active organization context; PostgreSQL RLS enforces this below the application layer.
- Platform-level users are separated from organization memberships.

### 6.2 Identity & access
- Email + password (Argon2id), email verification, password reset, session management and revocation; optional OAuth accounts.
- Account suspension at platform and organization level; immediate session revocation.
- Permission checks are deny-by-default; roles compose permissions; assignments can be scoped (organization, department, team).

### 6.3 Auditability
- Append-only `audit_events` for authentication events, permission/role changes, financial mutations, exports, AI tool executions with side effects, and platform admin actions.
- Background jobs and outbox events are persisted with status histories.

### 6.4 API standards
- REST under `/api/v1`, JSON, cursor pagination, standard error envelope, idempotency keys for side-effecting POSTs, request ids. See `docs/API_STANDARDS.md`.

### 6.5 Security & privacy
- OWASP ASVS-aligned controls, secure headers, rate limiting, validated inputs, least-privilege DB access, encrypted secrets, audit trail. See `docs/SECURITY_POLICY.md`.
- Data export and deletion workflows per organization; no cross-tenant leakage in logs, caches, or AI prompts.

### 6.6 Performance & reliability
- p95 < 300 ms for core CRUD under target load; all lists server-paginated and indexed.
- Availability SLO 99.9%/month API; graceful degradation as described in `docs/SYSTEM_ARCHITECTURE.md` §5.
- RPO ≤ 24h (daily backups + WAL archiving target ≤ 15 min), RTO ≤ 4h — documented in `docs/DEPLOYMENT_GUIDE.md`.

### 6.7 Accessibility & UX
- Light theme default with dark theme option; design tokens in `packages/ui`; keyboard navigable; contrast AA. See `docs/UI_UX_GUIDELINES.md`.

### 6.8 Configuration & white-labeling
- Product name, support links, default locale (English, India-friendly defaults: `Asia/Kolkata`, `INR`, `en-IN`), branding per organization stored in settings — never hardcoded in components or schema.

### 6.9 AI & voice
- Assistant answers only from authorised tools/data in the caller's tenant; executes actions only through typed tools with permission checks; high-impact tools require explicit user confirmation and are audited.
- Provider-agnostic: self-hosted models are the default; hosted providers are optional configuration.

## 7. Non-functional requirements

| Category | Requirement |
| --- | --- |
| Browser support | Latest two major versions of Chrome, Edge, Firefox, Safari; responsive from 360 px |
| Localisation | Externalised strings; `en-IN` default; date/number/currency via Intl |
| Observability | JSON logs with request id, health/readiness endpoints, audit trail |
| Backup | Daily logical backups + WAL archiving procedure; restore drill documented |
| Accessibility | WCAG 2.2 AA target |
| Maintainability | TypeScript strict, lint + format + typecheck + tests in CI |
| Licensing | Only permissive / OSI open-source dependencies (see `docs/OPEN_SOURCE_POLICY.md`) |

## 8. Release phases

The 38 modules are delivered across five implementation prompts after this foundation (see `docs/IMPLEMENTATION_ROADMAP.md`):

1. **P1** — Foundation completion: authentication, organizations, memberships, settings, RBAC, audit, notifications, file storage, admin shell.
2. **P2** — CRM & Sales + Client & Delivery.
3. **P3** — Marketing & Growth + Communication & Collaboration.
4. **P4** — HR & Workforce + Finance + Analytics + Automation core.
5. **P5** — AI & Voice assistant, integrations expansion, enterprise hardening.

## 9. Definition of done (all feature prompts)

- Contract (zod schema / OpenAPI) added before handler.
- Tenant isolation + permission tests passing; validation, error and audit paths tested.
- Migrations forward-only and applied in CI against real PostgreSQL.
- UI states covered (loading, empty, error, permission denied) and checked in browser at 390 px and 1280 px.
- Lint, typecheck, unit, integration and build green; no secrets or fabricated data.
- Docs updated (module spec, env vars, ADRs for new decisions).

## 10. Assumptions and open questions

- **Assumed**: Single-region deployment initially; multicurrency supported at data level, tax calculations are informational unless an accounting integration is configured.
- **Assumed**: Email delivery uses configurable SMTP; in dev, emails are logged to console rather than sent.
- **Assumed**: Default locale/currency/timezone `en-IN` / `INR` / `Asia/Kolkata` as an India-based agency platform; configurable per organization.
- **Open**: Payment gateway choice for SaaS subscription billing (abstraction in P4/P5).
- **Open**: Whether client collaborators count as paid seats — handled by entitlements, not schema.

## Prompt 1 implementation note (Platform Core)

Delivered and wired through the API and web app: authentication and sessions (cookie-based, CSRF same-origin check, lockout, rate limits), password recovery (single-use expiring tokens; email delivery requires `EMAIL_PROVIDER` configuration), user profile, organization management and switching, organization settings (general/localization/branding/team/security/notifications/integrations), invitations and member management, configurable RBAC with protected system roles and privilege-escalation/last-owner guards, departments, teams, audit logging with request correlation, a separate Platform Super Admin layer with a CLI bootstrap, and SaaS subscription/entitlement foundations. Subscription plans, permissions and system roles are seeded as catalog data only; a clean database contains no organizations, users, departments, teams or business records.

Not included in Prompt 1: email verification, MFA/SSO, payment gateway integration, support impersonation, scoped department/team permission evaluation, and all Prompt 2+ modules (CRM, leads, outreach, pipeline, proposals, contracts, clients). See `docs/IMPLEMENTATION_ROADMAP.md`.
