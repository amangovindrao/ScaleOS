# Module Inventory — All 38 Modules

Master index of every ScaleOn OS module. Detailed specifications (purpose, users, features, data owned/consumed, API boundaries, permissions, events, dependencies, failure cases, testing requirements) are in `docs/modules/`. Dependency rationale and event catalog are in `docs/MODULE_DEPENDENCIES.md`.

Phases refer to implementation prompts after this foundation: **P1** Identity/Settings/Foundation, **P2** CRM & Delivery, **P3** Marketing & Communication, **P4** HR, Finance, Analytics, Automation, **P5** AI/Voice, Integrations expansion, Hardening.

## CRM & Sales — `docs/modules/01-crm-and-sales.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M01 | Lead Management | `crm.leads` | P2 | M02, M03, M05, M28 | Capture, qualify, assign and convert leads |
| M02 | Contacts & Companies | `crm.companies`, `crm.contacts` | P2 | M12, M36 | Client directory linking people and organisations |
| M03 | Sales Pipeline & Deals | `crm.deals` | P2 | M02, M04, M30 | Pipelines, stages, forecasting, win/loss |
| M04 | Quotations, Proposals & Approvals | `crm.quotations` | P2 | M02, M03, M13, M33 | Priced proposals with versioning and internal approval |
| M05 | Activity & Task Management | `crm.activities` | P2 | M28, M32, M30 | Sales/service follow-up activities and reminders |
| M06 | Meeting & Appointment Scheduling | `crm.meetings` | P2 | M32, M28, M31 | Schedule meetings, attendees, outcomes |

## Client & Delivery — `docs/modules/02-client-and-delivery.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M07 | Client Portal | `portal.access` | P2 | M09, M12, M13, M23, M36 | Scoped external access to client work |
| M08 | Client Onboarding | `delivery.onboarding` | P2 | M03, M09, M10, M12 | Reusable checklists and intake |
| M09 | Project Management | `delivery.projects` | P2 | M10, M11, M12, M26 | Projects, milestones, members, health |
| M10 | Task Management | `delivery.tasks` | P2 | M09, M12, M13 | Assignable tasks, subtasks, dependencies |
| M11 | Time Tracking | `delivery.time` | P2 | M09, M10, M23 | Timers, timesheets, billable effort |
| M12 | File & Asset Management | `delivery.files` | P1/P2 | storage adapter, M35 | Tenant-scoped files, signed URLs, validation |
| M13 | Approval & Feedback Management | `delivery.approvals` | P2 | M36, M28 | Generic internal/client approvals |

## Marketing & Growth — `docs/modules/03-marketing-and-growth.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M14 | Marketing Campaigns | `marketing.campaigns` | P3 | M01, M03, M15–M18, M26 | Campaign planning, spend, ROI |
| M15 | Content Management | `marketing.content` | P3 | M12, M13, M14 | Content planning, review, publishing |
| M16 | Social Media Management | `marketing.social` | P3 | M31, M12, M15 | Compose, schedule and track social posts |
| M17 | Email & SMS Marketing | `marketing.email` | P3 | M01, M02, M31, email adapter | Audiences, consent, bulk sending, tracking |
| M18 | Landing Pages, Forms & Funnels | `marketing.landing_pages` | P3 | M01, M12, M14 | Hosted lead-capture pages and forms |

## HR & Workforce — `docs/modules/04-hr-and-workforce.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M19 | Employee Management | `hr.employees` | P4 | M36, M12 | Employee records, org structure, lifecycle |
| M20 | Attendance Management | `hr.attendance` | P4 | M19, M21, M36 | Clock in/out, shifts, regularisation |
| M21 | Leave Management | `hr.leave` | P4 | M13, M19, M20 | Leave types, balances, requests, calendar |
| M22 | Recruitment Management | `hr.recruitment` | P4 | M06, M12, M13, M19 | Openings, candidates, interviews, offers |

## Finance — `docs/modules/05-finance.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M23 | Invoices & Business Quotations | `finance.invoices` | P4 | M02, M04, M11, M24, M33 | Client invoicing, numbering, receivables state |
| M24 | Payments & Collections | `finance.payments` | P4 | M23, M31, M17 | Payment recording, allocation, reminders |
| M25 | Expense Management | `finance.expenses` | P4 | M13, M19, M09, M12 | Expense claims, policies, reimbursement |
| M26 | Budgeting & Profitability | `finance.budgets` | P4 | M09, M11, M23, M24, M25 | Budgets, burn, client profitability |

## Communication & Collaboration — `docs/modules/06-communication-and-collaboration.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M27 | Internal Communication / Chat | `comm.inbox` | P3 | M28, M12, M36 | Channels, DMs, mentions, real-time delivery |
| M28 | Notifications | `comm.notifications` | P1/P3 | M36, email adapter | In-app/email notifications and preferences |
| M32 | Calendar & Scheduling | `comm.calendar` | P3 | M06, M21, M31 | Internal calendar, recurrence, ICS, sync |
| M34 | Team Collaboration & Knowledge Base | `comm.knowledge` | P3 | M36, M12 | Internal wiki, SOPs, versioned pages |

## Analytics — `docs/modules/07-analytics.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M29 | Reporting & Business Intelligence | `analytics.reports` | P4 | all transactional modules, worker | Curated dashboards, scheduled reports, exports |

## Automation & Platform — `docs/modules/08-automation-and-platform.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M30 | Automation & Workflow Builder | `automation.workflows` | P4 | M28, M31, M38, worker | Event/schedule-triggered workflows with safe actions |
| M31 | Third-Party Integration Management | `integrations.connections` | P4/P5 | worker, M35 | Governed connectors, secrets, webhooks, sync |
| M33 | Document Management & Generation | `documents` | P3 | M12, M36, worker | Branded PDF/document generation from templates |
| M35 | SaaS Subscription, Billing & Plans | `billing.subscription` | P1/P5 | M36, M31 | Platform plans, entitlements, usage limits |
| M36 | Organization Administration | `platform.*` | P1 | identity, M35, M37 | Org settings, members, roles, departments, platform admin |
| M37 | Audit Logs & Security | `platform.audit`, `platform.security` | P1 | all modules | Immutable audit trail and session security center |

## AI & Voice — `docs/modules/09-ai-and-voice.md`

| ID | Module | Code / permission root | Phase | Depends on | Summary |
| --- | --- | --- | --- | --- | --- |
| M38 | AI Assistant & Voice Automation | `ai.*` | P5 | AI runtime adapters, all modules, M12, M35, M37 | Voice-first assistant using permission-checked tools |

## Count check

| Domain | Modules | IDs |
| --- | --- | --- |
| CRM & Sales | 6 | M01–M06 |
| Client & Delivery | 7 | M07–M13 |
| Marketing & Growth | 5 | M14–M18 |
| HR & Workforce | 4 | M19–M22 |
| Finance | 4 | M23–M26 |
| Communication & Collaboration | 4 | M27, M28, M32, M34 |
| Analytics | 1 | M29 |
| Automation & Platform | 6 | M30, M31, M33, M35, M36, M37 |
| AI & Voice | 1 | M38 |
| **Total** | **38** | M01–M38 |

## Foundational capabilities available now (this setup)

The setup phase implements cross-cutting foundations only (no module business logic): monorepo and shared packages, permission catalog and evaluator (M36/M37 substrate), foundational database schema for organizations, identity, RBAC, settings, entitlements, audit, notifications, files, integrations, jobs, outbox and AI sessions/tool executions, auth/RBAC/tenancy designs, API error envelope, health/readiness and worker bootstrap.
