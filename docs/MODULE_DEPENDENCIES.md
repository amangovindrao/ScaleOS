# Module Dependencies & Event Catalog

Rules that keep the modular monolith decoupled:

1. **No cross-module table access.** A module reads/writes another module's entities only through that module's exported service interface (in-process) or by reacting to its events.
2. **Dependencies point inward to foundations.** Identity (`users`, `sessions`), tenancy/membership, RBAC, audit, files, notifications, jobs/outbox are foundation services every module may use. Domain modules never import each other's internals.
3. **Side effects between modules use domain events** via the transactional outbox. Synchronous service calls are allowed only for reads needed to validate a command (e.g., checking a project exists).
4. **One publisher per event type** (the module that owns the aggregate).
5. **Event naming:** `<domain>.<aggregate>.<past_tense_action>` in `v1`, with an `EventEnvelope` (`eventId`, `eventType`, `eventVersion`, `organizationId`, `occurredAt`, `actor`, `correlationId`, `causationId`, `payload`). Backward-compatible additive changes stay in `v1`; breaking changes create `.v2` and consumers migrate.
6. **Consumers are idempotent**, dedupe on `(consumer_name, event_id)` in `processed_events`, and never assume ordering across aggregates.

## 1. Dependency graph (compile/ownership dependencies)

```mermaid
flowchart TD
    subgraph Foundation
        F[Identity · Tenancy · RBAC · Audit · Files · Notifications · Jobs/Outbox · Entitlements]
    end
    subgraph CRM
        M01[M01 Leads] --> M02[M02 Contacts & Companies]
        M01 --> M03[M03 Deals]
        M01 --> M05[M05 Activities]
        M03 --> M04[M04 Quotations]
        M06[M06 Meetings]
    end
    subgraph Delivery
        M07[M07 Client Portal] --> M09[M09 Projects]
        M08[M08 Onboarding] --> M09
        M09 --> M10[M10 Tasks]
        M09 --> M11[M11 Time]
        M13[M13 Approvals]
    end
    subgraph Marketing
        M14[M14 Campaigns] --> M15[M15 Content] & M16[M16 Social] & M17[M17 Email/SMS] & M18[M18 Landing Pages]
    end
    subgraph HR
        M19[M19 Employees] --> M20[M20 Attendance] & M21[M21 Leave] & M22[M22 Recruitment]
    end
    subgraph Finance
        M23[M23 Invoices] --> M24[M24 Payments]
        M25[M25 Expenses] --> M26[M26 Budgets & Profitability]
        M23 --> M26
        M11 --> M23
    end
    subgraph Platform
        M30[M30 Automation]
        M31[M31 Integrations]
        M33[M33 Documents]
        M35[M35 Subscription/Billing]
        M36[M36 Organization Admin]
        M37[M37 Audit & Security]
        M38[M38 AI & Voice]
    end
    M29[M29 Analytics]
    CRM --> Delivery
    Delivery --> Finance
    CRM --> Finance
    CRM --> Marketing
    Delivery --> Marketing
    M30 --> CRM & Delivery & HR & Finance
    M38 --> CRM & Delivery & HR & Finance & M29
    M29 --> CRM & Delivery & HR & Finance & Marketing
    F --> Platform
```

Reading the graph: arrows mean "primary consumer → publisher/provider" for domain data; every module also depends on the Foundation layer.

## 2. Direct dependency matrix (primary)

| Module | Reads/uses services from | Reacts to events from | Emits to consumers |
| --- | --- | --- | --- |
| M01 Leads | M02, M03, M05, M36 | M18 (`form.submitted`) | M03, M08, M14, M28, M29 |
| M02 Contacts/Companies | M12, M36 | M01 (`lead.converted`), M24 (`payment.received` stats) | M01, M03, M04, M14, M23, M24 |
| M03 Deals | M02, M04, M36 | M01 (`lead.converted`), M04 (`quotation.approved`) | M01, M08, M14, M26, M29, M30 |
| M04 Quotations | M02, M03, M13, M33 | M13 (`approval.resolved`) | M03, M08, M23, M28 |
| M05 Activities | M28, M32, M30 | — | M28 (reminders), M29 |
| M06 Meetings | M32, M28, M31 | M32 (`event.cancelled`) | M22 (interviews), M28, M32 |
| M07 Client Portal | M09, M12, M13, M23, M36 | approvals/invoices (display) | M28, M34 |
| M08 Onboarding | M03, M09, M10, M12, M17 | M03 (`deal.won`) | M09, M28 |
| M09 Projects | M10, M11, M12, M26, M36 | M08 (`onboarding.completed`), M03 (`deal.won`) | M10, M11, M26, M27, M29, M30 |
| M10 Tasks | M09, M12, M13, M36 | M09 (`project.created`), M13 (`approval.resolved`) | M28, M29, M30 |
| M11 Time | M09, M10, M23, M36 | M23 (`invoice.issued`), M19 (`employee.offboarded`) | M23, M26, M29, M30 |
| M12 Files | storage adapter, M35, M36 | — | M28 (scan complete) |
| M13 Approvals | M36, M28 | — | M04, M10, M15, M21, M22, M25, M28 |
| M14 Campaigns | M01, M03, M15–M18, M26 | M01, M03, M17, M16 (attribution) | M29, M30 |
| M15 Content | M12, M13, M14 | M13 (`approval.resolved`) | M16, M28, M29 |
| M16 Social | M31, M12, M15 | M31 (`connection.disconnected`) | M14, M28 |
| M17 Email/SMS | M01, M02, M31, email adapter | M02 (list sync), M23 (`invoice.overdue` dunning) | M01, M14, M29 |
| M18 Landing Pages | M01, M12, M14 | — | M01, M14, M28 |
| M19 Employees | M12, M36, M33 | M36 (`member.joined`, `member.removed`) | M20, M21, M29, M30, M38 |
| M20 Attendance | M19, M21, M36 | M21 (`leave.approved`), M19 (`employee.offboarded`) | M29 |
| M21 Leave | M13, M19, M20, M36 | M13 (`approval.resolved`) | M20, M28, M29, M32 |
| M22 Recruitment | M06, M12, M13, M19, M33 | M13 (`approval.resolved`) | M19, M28 |
| M23 Invoices | M02, M04, M11, M24, M33 | M24 (`payment.received`) | M07, M11, M24, M26, M28, M29 |
| M24 Payments | M23, M31, M17 | M23 (`invoice.issued`), gateway webhook | M02, M14, M23, M26, M28, M29 |
| M25 Expenses | M13, M19, M09, M12 | M13 (`approval.resolved`) | M26, M29, M30 |
| M26 Budgets | M09, M11, M19, M23, M24, M25 | time/expense/invoice/payment events | M28, M29, M30 |
| M27 Chat | M28, M12, M36 | M09 (`project.created`), M36 (`member.removed`) | M28 |
| M28 Notifications | M36, email adapter | allowlisted events across modules | UI/WebSocket |
| M29 Analytics | all transactional modules | read-model events | M28 (scheduled reports) |
| M30 Automation | M28, M17, M31, M38, module actions | allowlisted events | modules via actions |
| M31 Integrations | M35, secret service | M35 (`subscription/changed`) | M16, M17, M24, M32 |
| M32 Calendar | M06, M21, M28, M31 | meetings, leave, sync webhooks | M06, M28 |
| M33 Documents | M04, M19, M22, M23, M12, M36 | — | source modules, M12 |
| M34 Knowledge Base | M36, M12 | M36 (`member.removed`) | M38 (retrieval) |
| M35 Subscription | M36, M31 | M36 (`tenant.created`), gateway webhooks | M12, M28, M30, M38 (limits) |
| M36 Org Admin | identity, M35, M37 | M35 (`subscription.changed`) | all modules |
| M37 Audit & Security | all modules (emit) | — | M36 |
| M38 AI & Voice | all modules via tool registry, M12, M34, M35, M37 | M36, M19, M35 | M28, M37 |

## 3. Event catalog (v1)

| Event | Publisher | Primary consumers |
| --- | --- | --- |
| `crm.lead.created` | M01 | M14 (attribution), M28, M29 |
| `crm.lead.assigned` | M01 | M28 |
| `crm.lead.converted` | M01 | M02, M03, M29 |
| `crm.company.created` / `crm.company.updated` | M02 | M29 |
| `crm.contact.created` | M02 | M17 (list sync opt-in), M29 |
| `crm.deal.created` | M03 | M29 |
| `crm.deal.stage_changed` / `crm.deal.won` / `crm.deal.lost` | M03 | M08, M14, M26, M28, M29, M30 |
| `crm.quotation.sent` / `approved` / `rejected` / `accepted` | M04 | M03, M08, M23, M28 |
| `crm.activity.created` / `completed` / `overdue` | M05 | M28, M29 |
| `crm.meeting.scheduled` / `completed` / `cancelled` | M06 | M32, M28 |
| `portal.comment.created` | M07 | M28 |
| `delivery.onboarding.started` / `completed` | M08 | M09, M28 |
| `delivery.project.created` / `status_changed` / `completed` | M09 | M10, M27, M26, M28, M29, M30 |
| `delivery.task.created` / `assigned` / `completed` | M10 | M28, M29, M30 |
| `delivery.time.submitted` / `approved` | M11 | M26, M29, M30 |
| `delivery.file.uploaded` / `deleted` | M12 | M29 |
| `delivery.approval.requested` / `resolved` | M13 | M04, M10, M15, M21, M22, M25, M28 |
| `marketing.campaign.created` / `launched` / `completed` | M14 | M29, M30 |
| `marketing.content.created` / `approved` / `published` | M15 | M16, M29 |
| `marketing.post.scheduled` / `published` / `failed` | M16 | M14, M28 |
| `marketing.email_campaign.sent` / `email.bounced` / `email.unsubscribed` | M17 | M14, M02 (suppression), M29 |
| `marketing.form.submitted` / `landing_page.published` | M18 | M01, M14 |
| `hr.employee.created` / `updated` / `offboarded` | M19 | M20, M21, M11, M38, M30 |
| `hr.attendance.clocked_in` / `clocked_out` / `regularized` | M20 | M29 |
| `hr.leave.requested` / `approved` / `rejected` / `cancelled` | M21 | M20, M32, M28, M29 |
| `hr.candidate.applied` / `stage_changed` / `offer.accepted` | M22 | M19, M28 |
| `finance.invoice.created` / `issued` / `paid` / `overdue` / `voided` | M23 | M11, M24, M07, M17, M26, M28, M29 |
| `finance.payment.received` / `allocated` / `failed` / `refunded` | M24 | M02, M23, M26, M28, M29 |
| `finance.expense.submitted` / `approved` / `rejected` / `reimbursed` | M25 | M26, M28, M29 |
| `finance.budget.exceeded` | M26 | M28, M30 |
| `comm.channel.created` / `message.sent` / `mention.created` | M27 | M28 |
| `comm.calendar.event_created` / `event_updated` / `event_cancelled` | M32 | M06, M28 |
| `comm.knowledge.page_published` | M34 | M38 (retrieval index) |
| `analytics.report.generated` / `export.completed` | M29 | M28 |
| `automation.workflow.published` / `workflow_run.started|completed|failed` | M30 | M28, M29 |
| `integrations.connection.connected` / `disconnected` / `error` / `sync.completed` / `sync.failed` | M31 | M16, M17, M24, M28, M32 |
| `documents.document.generated` | M33 | M28 |
| `billing.subscription.changed` / `entitlement.changed` / `trial.expiring` / `usage.limit_reached` | M35 | M38, M28, M30, M36 |
| `platform.member.invited` / `joined` / `removed` / `role.changed` / `organization.settings_updated` / `tenant.created` / `tenant.suspended` | M36 | M19, M27, M34, M38, M28 |
| `ai.session.started` / `tool.executed` / `tool.confirmation_requested` / `usage.recorded` | M38 | M37 (audit mirror), M35 (metering) |

Event constants live in `packages/types/src/events.ts`; adding an event requires updating this catalog and module spec.

## 4. Circular dependency resolution

- **M01 ↔ M03:** Leads converts into Deals; Deals consumes `crm.lead.converted` asynchronously and never calls Lead internals. Lead conversion orchestrates via Deal's public service.
- **M09 ↔ M23/M11:** Projects are the container; Invoices consume time entries and projects read invoice status via read-only projections. Invoicing never writes project tables; project completion checks come from M26 profitability projections.
- **M19 ↔ M36:** Membership changes are events from M36; M19 owns employment data only.
- **M30 ↔ domain modules:** Automations call module action interfaces (registered as typed actions) — domain modules never depend on M30 code.
- **M38 ↔ domain modules:** AI tools call the same module service interfaces and permission evaluator; domain modules contain no AI code.

## 5. Enforcement checklist (code review)

- Import boundary test: a module folder may import `foundation/*` and its own files only.
- Every new event added to `packages/types/src/events.ts` + this catalog.
- Every module has its spec updated when API/permissions/events change.

## Prompt 1 module status and dependencies

Implemented foundations that later modules depend on:

- `auth` (sessions, password recovery, register/login/logout, membership resolution) — no module dependencies; used by the global guard.
- `audit` — depends on Prisma only; called by every module.
- `organizations` — depends on auth, audit, `@scaleon/permissions`.
- `members` (members + invitations) — depends on organizations, rbac, structure, audit.
- `rbac` (roles) — depends on `@scaleon/permissions`, audit.
- `structure` (departments, teams) — depends on auth, audit, organizations.
- `users` (profile) — depends on auth, audit.
- `subscriptions` (plans, entitlements) — depends on organizations, audit; exposes feature checks for later modules.
- `integrations` — depends on organizations, audit; credentials are stored as references only.
- `platform` — depends on organizations, subscriptions, audit; platform-scope permissions only.

Later modules (Prompt 2+) must depend on `organizations` for tenant context, `auth` guards and `@RequirePermissions`, `audit` for events, `subscriptions` entitlements for paid features, and `structure` for department/team scoping. No later module may query across organizations without an explicit platform permission.
