# ScaleOn OS — Product Vision

## 1. Vision statement

**ScaleOn OS is the operating system for modern agencies.** It gives agency leadership, operations, sales, delivery, marketing, finance and HR one shared, permission-aware workspace — and a voice-first AI assistant that can operate that workspace on their behalf.

Every client, deal, project, campaign, invoice, employee and conversation lives in one place, connected by real data instead of spreadsheets and disconnected tools.

## 2. Who it is for

| Segment | Primary users | Job to be done |
| --- | --- | --- |
| Digital / marketing / creative agencies | Founders, account managers, project managers, delivery teams | Run clients, projects and campaigns profitably from one place |
| Consulting and professional-services firms | Partners, consultants, operations leads | Track pipeline, delivery, time and utilisation |
| Scaling agencies (10–200 people) | Department heads, HR, finance | Consistent processes, role-based access, automation |
| Agency partners / clients | External collaborators | Give clients visibility through a scoped portal without exposing internal data |

## 3. Core problems

1. **Tool sprawl** — agencies juggle CRM, project management, time tracking, marketing, HR, accounting and chat tools that do not share data.
2. **Manual status chasing** — leaders ask "what's the status of X?" dozens of times a day; reporting is assembled by hand.
3. **Repetitive work** — logging leads, creating tasks after a won deal, sending reminders and drafting follow-ups are performed manually over and over.
4. **Access without control** — client-facing and departmental access is all-or-nothing, increasing data-leak risk.
5. **Voice is absent** — mobile-first leaders cannot ask questions or trigger workflows while away from a desk.

## 4. Product pillars

1. **One connected operating system** — all modules share an organization, identity, permission and event model. A deal won can trigger an onboarding checklist, a project, a notification and an invoice draft through events, not point-to-point code.
2. **Multi-tenant SaaS** — strict tenant isolation by organization, with platform-level administration separated from tenant data.
3. **Permission-aware by design** — every API, AI tool and UI action is evaluated against the same permission model.
4. **Voice-first AI assistant** — users can speak to the OS: ask questions about their data and execute approved workflows through typed, permission-checked tools. Text chat works too; voice is the first-class interaction.
5. **Extensible automation** — integrations, webhooks and a workflow engine let each agency adapt ScaleOn OS to how it works.
6. **Simple on the surface** — light, clean interface by default; complexity stays behind the scenes.
7. **Free-first, open-source friendly** — the entire stack can run on open-source software with no mandatory paid dependency.

## 5. Product principles

- **Do not make the user feel the complexity.** One navigation level, plain language, progressive disclosure, light default theme.
- **No fabricated data.** Empty states are honest; dashboards never invent numbers.
- **Tenant safety is non-negotiable.** No feature ships without organization scoping and permission checks.
- **Fast where it matters.** Server pagination, indexed queries, optimistic UI only where safe, background jobs for slow work.
- **Everything important is auditable.** Security-sensitive and financial actions produce audit events.
- **AI acts through the same rules as people.** Tools enforce permissions, tenant scope and human confirmation for high-impact actions.
- **White-label friendly.** Product name, logo and brand colours are configuration, not hardcoded UI strings.

## 6. What ScaleOn OS deliberately is not

- Not a personal to-do app or a single-team tool without organizations.
- Not a marketplace or a public social network.
- Not a licensed tax/statutory accounting engine; finance modules provide invoicing, payments, expenses and profitability, and integrate with external accounting where needed.
- Not a real-time video conferencing product; it schedules meetings and integrates with meeting providers.
- Not an AI model trainer; it uses models through provider abstractions.

## 7. Success measures (product level)

| Measure | Target direction | How measured |
| --- | --- | --- |
| Time to complete a core workflow (e.g., lead → deal → project → invoice) | Down | Instrumented UI timings in analytics |
| Daily active voice/text assistant usage per organisation | Up | AI session records |
| Tasks automated by workflows | Up | Workflow run records |
| Tenant-isolation incidents | Zero | Security tests + audit review |
| p95 API latency for core CRUD requests | < 300 ms at target load | API telemetry |
| Uptime of core API | 99.9% monthly (SLO) | Health/metrics (see `docs/SYSTEM_ARCHITECTURE.md`) |

## 8. Tenancy and roles in one glance

- **Platform level** (ScaleOn staff): operate tenants, plans, entitlements, platform audit.
- **Organization level** (an agency): owner, administrators, managers and employees with granular permissions.
- **External collaborators** (clients, contractors): scoped access through membership type and role assignment scope.

Details: `docs/MULTI_TENANCY.md`, `docs/AUTHORIZATION_AND_RBAC.md`.

## 9. Roadmap framing

Delivery is split into five implementation prompts after this foundation (identity & settings → core CRM/delivery → marketing/communication → HR/finance/reporting/automation → AI/voice/integrations/hardening). The complete mapping of all 38 modules is in `docs/IMPLEMENTATION_ROADMAP.md`.
