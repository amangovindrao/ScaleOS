# Audit Logging

Foundation table: `audit_events` (`database/schema/platform.prisma`). Related module: M37 (`docs/modules/08-automation-and-platform.md`).

## 1. Principles

- **Append-only and immutable** — no `updated_at`, no `deleted_at`; a database trigger rejects `UPDATE` and `DELETE` (`audit_events_immutable`).
- **Written in the same transaction** as the mutation it records (via `AuditService.record(tx, event)`), so there is no window where a change exists without its audit row. For security/financial actions, an audit write failure fails the transaction (fail-closed).
- **Tenant-scoped** — `organization_id` present for org actions; platform-level actions have `organization_id IS NULL` or the affected org id with `actor_type = platform_admin`.
- **No secrets or sensitive free text** — never store passwords, tokens, session ids, API keys, card numbers or file contents. `before_state` / `after_state` are diff snapshots with sensitive fields redacted via a central redactor.
- **Queryable** — indexed by `(organization_id, created_at desc)`, `(organization_id, resource_type, resource_id)`, `(actor_user_id, created_at desc)`.

## 2. Record shape

| Field | Description |
| --- | --- |
| `id` | UUIDv7 |
| `organization_id` | Tenant (nullable for platform-level rows) |
| `actor_type` | `user`, `platform_admin`, `system`, `ai`, `integration` |
| `actor_user_id` | User id when a person acted (also for AI on behalf of a user; `metadata.on_behalf_of`) |
| `actor_ip`, `actor_user_agent` | Request metadata (nullable for jobs) |
| `action` | Stable dotted name, e.g. `finance.invoice.issued`, `auth.login.failed` |
| `resource_type`, `resource_id` | Affected entity |
| `before_state`, `after_state` | Redacted JSON snapshots (changed fields for updates) |
| `metadata` | Extra context: `reason`, `source`, `impersonatedBy`, correlation ids |
| `request_id` | Correlates API request, logs and outbox events |
| `created_at` | `timestamptz` |

## 3. Action naming & required events

`<domain>.<resource>.<past_tense_event>` — consistent with event names where overlapping.

| Category | Required audit actions |
| --- | --- |
| Authentication | `auth.register`, `auth.email_verified`, `auth.login.succeeded`, `auth.login.failed`, `auth.login.locked`, `auth.logout`, `auth.password.reset_requested`, `auth.password.reset`, `auth.password.changed`, `auth.session.revoked` |
| Access control | `platform.member.invited`, `platform.member.joined`, `platform.member.suspended`, `platform.member.removed`, `platform.member.role_assigned`, `platform.role.created`, `platform.role.updated`, `platform.role.deleted`, `platform.security.session_revoked` |
| Organization | `platform.organization.created`, `platform.organization.settings_updated`, `platform.organization.suspended`, `platform.organization.slug_changed` |
| Integrations | `integrations.connection.connected`, `integrations.connection.disconnected`, `integrations.connection.secret_rotated` |
| Finance | `finance.invoice.issued`, `finance.invoice.voided`, `finance.invoice.sent`, `finance.payment.recorded`, `finance.payment.reversed`, `finance.expense.approved`, `finance.expense.rejected`, `finance.expense.reimbursed` |
| Data access | `data.export.requested`, `data.export.downloaded`, `delivery.file.deleted` |
| AI | `ai.tool.executed`, `ai.tool.confirmation_approved`, `ai.tool.confirmation_rejected`, `ai.settings.updated` |
| Platform admin | `platform.tenant.created`, `platform.tenant.suspended`, `platform.tenant.reactivated`, `platform.support.access.started`, `platform.support.access.ended`, `platform.plan.changed`, `platform.audit.exported` |

Every module spec lists the actions it owns; adding an action requires updating this table or the module spec.

## 4. What is NOT an audit event

- Routine reads (except sensitive exports/compensation access where unit rules require).
- High-frequency UI telemetry or product analytics (separate, privacy-respecting analytics later).
- Debug logs (structured application logs with pino, not audit).

## 5. Viewing & export

- `GET /api/v1/audit-events` — filter by `action`, `actorUserId`, `resourceType`, `resourceId`, `from`, `to`; cursor pagination; permission `platform.audit.read`.
- `POST /api/v1/audit-events/export` — async job producing CSV file via M12 (signed URL, expiring); permission `platform.audit.export`; export itself audited (`data.export.requested`, `platform.audit.exported`).
- Platform staff query cross-tenant via `/api/v1/platform/audit-events` with `platform.tenant_audit.read` (platform scope); every such query is itself recorded (`platform.audit.viewed` optional for large pulls at P5).

## 6. Retention

- Default 365 days per organization (plan-configurable). Purge job runs nightly in batches after archival/export window; purge is done by a platform-access job restricted to `audit_events` older than retention and records a system audit row `platform.audit.purged` with counts.
- Backups retain audit data per backup policy (`docs/DEPLOYMENT_GUIDE.md`).

## 7. Application logs (separate from audit)

- JSON logs via pino: `timestamp`, `level`, `msg`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `organizationId`, `userId`, `module`, `errorCode`.
- pino redaction paths for `req.headers.cookie`, `req.headers.authorization`, `*.password`, `*.token`, `*.secret`, `*.refreshToken`. Free-text AI/chat content is never logged.
- Log level from `LOG_LEVEL`; pretty-printed in development only.

## 8. Tests

- Trigger test: direct SQL `UPDATE`/`DELETE` on `audit_events` fails (database integration test).
- Redactor test: secrets/tokens/password fields never appear in serialized audit payloads.
- API tests (P1+): viewer permission, cross-tenant isolation, export job audit.

## Prompt 1 audit implementation

- Writer: `apps/api/src/audit/audit.service.ts` — inserts into `audit_events` with actor type/user id, actor IP/user agent, `organization_id`, `action`, `resource_type`, `resource_id`, `before_state`, `after_state`, `metadata`, `request_id`, timestamp. The table is protected against update/delete by trigger (see initial migration).
- Action naming: `<domain>.<resource>.<event>`. Implemented actions:
  - Auth/users: `auth.register`, `auth.login.succeeded`, `auth.login.failed`, `auth.logout`, `auth.session.revoked`, `auth.sessions.revoked_all`, `auth.password_changed`, `auth.password_reset.requested`, `auth.password_reset.completed`, `organization.switched`, `invitation.accepted`, `user.profile.updated`, `user.avatar.updated`, `user.avatar.removed`.
  - Organization: `organization.created`, `organization.updated`, `organization.settings.updated`, `organization.security.updated`.
  - Members/invitations: `invitation.created`, `invitation.resent`, `invitation.revoked`, `member.updated`, `member.suspended`, `member.reactivated`, `member.removed`.
  - RBAC: `role.created`, `role.updated`, `role.deleted`.
  - Structure: `department.created`, `department.updated`, `department.archived`, `department.members.updated`, `team.created`, `team.updated`, `team.archived`, `team.members.updated`.
  - Integrations/subscriptions/platform: `integration.created`, `integration.updated`, `integration.disconnected`, `platform.subscription.updated`, `platform.organization.suspended`, `platform.organization.activated`, `platform.bootstrap.completed`.
- Read APIs: `GET /organizations/current/audit-logs` (requires `audit_logs.view`), `GET /organizations/current/security-logs` (auth/membership/role events), `GET /platform/audit-logs` (platform-scope permission only, filterable by action such as `platform.`).
- Never recorded: passwords, password hashes, session tokens, reset/invitation tokens, API keys or integration secret values. Integration records store only a credentials reference/label.
- Failed logins for non-existent emails are not attributed to a user and are not persisted to an organization; they are rate-limited and can be logged at the API log level.
