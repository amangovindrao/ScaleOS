# Multi-Tenancy Architecture

Decision record: `docs/DECISIONS/ADR-002-multi-tenancy-shared-schema-rls.md`.
Implemented foundations: `database/schema/*.prisma`, RLS section of `database/migrations/*_init/migration.sql`, `database/src/tenant.ts`, tests in `database/tests/tenant-isolation.test.ts`.

## 1. Tenant model

- **Tenant = Organization** (one agency). Everything a tenant owns carries `organization_id uuid not null`.
- **Platform** is the SaaS operator level (ScaleOn staff). Platform staff are `users` with platform-scope role assignments (`user_role_assignments.organization_id IS NULL`), not members of tenant organizations.
- **Global tables (no `organization_id`, no RLS):** `users`, `user_profiles`, `user_auth_accounts`, `sessions`, `auth_tokens`, `permissions`, `features`, `plans`, `plan_features`, `platform_settings`, `processed_events`. These contain identity or catalog data shared by design.
- **Platform-scoped rows inside tenant-shaped tables:** system roles (`roles.organization_id IS NULL`, `scope = platform`), platform assignments, platform audit rows, global outbox events. They are only visible through explicit platform access.
- **Hybrid future path:** the schema is deployment-agnostic; a dedicated database per enterprise tenant uses the same migrations and code with a different `DATABASE_URL`.

## 2. Ownership map of foundational tables

| Table | Scope | `organization_id` | RLS |
| --- | --- | --- | --- |
| `users`, `user_profiles`, `user_auth_accounts`, `sessions`, `auth_tokens` | Global identity | — | No (accessed via auth/platform services) |
| `organizations` | Tenant root | `id` is the tenant id | Yes (policy on `id`) |
| `organization_memberships`, `organization_invitations`, `organization_settings`, `organization_feature_entitlements` | Tenant | not null | Yes |
| `departments`, `teams`, `team_members` | Tenant | not null | Yes |
| `roles` | Tenant roles + platform system roles | nullable | Yes (`organization_id` match, or platform-only when `organization_id IS NULL` via bypass policy) |
| `role_permissions` | Tenant/platform roles | nullable | Yes |
| `user_role_assignments` | Tenant/platform | nullable | Yes |
| `audit_events` | Tenant + platform | nullable | Yes (INSERT/SELECT only; immutable trigger) |
| `notifications` | Tenant | not null | Yes |
| `files` | Tenant | not null | Yes |
| `integration_connections`, `integration_sync_runs` | Tenant | not null | Yes |
| `background_jobs` | Tenant or platform | nullable | Yes |
| `outbox_events`, `idempotency_keys` | Tenant or platform | nullable | Yes |
| `ai_sessions`, `ai_messages`, `ai_tool_executions` | Tenant | not null | Yes |
| `permissions`, `features`, `plans`, `plan_features`, `platform_settings` | Global catalog | — | No (read-only catalog via platform access) |

## 3. Enforcement layers (defence in depth)

### Layer 1 — Application / API
1. Authenticate session → user.
2. Resolve organization: `X-Organization-Id` header or `sessions.active_organization_id`.
3. Verify an `organization_memberships` row for `(userId, organizationId)` with `status = active` and matching `member_type`; if suspended or absent → `403 FORBIDDEN`.
4. Build request-scoped `TenantContext { requestId, userId, organizationId, membershipId, memberType, permissions }`.
5. Every repository call goes through a tenant-scoped Prisma transaction (`withTenant`).

### Layer 2 — Data access helper
```ts
await withTenant(prisma, organizationId, async (tx) => {
  // tx has app.current_org_id set transaction-locally
});
```
`withTenant` runs `SELECT set_config('app.current_org_id', $1, true)` inside an interactive transaction. Any query on a tenant table without a matching context returns zero rows and inserts/updates fail — the database refuses, not the application.

### Layer 3 — PostgreSQL RLS (forced)
Every tenant table has:
```sql
ALTER TABLE "<table>" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "<table>" FORCE ROW LEVEL SECURITY;
CREATE POLICY "<table>_tenant_isolation" ON "<table>"
  USING (
    "organization_id" = nullif(current_setting('app.current_org_id', true), '')::uuid
    OR coalesce(current_setting('app.bypass_rls', true), 'off') = 'on'
  )
  WITH CHECK ( ... same expression ... );
```
- `FORCE` means even the table owner (the application's DB role) is subject to the policy.
- The bypass GUC is set **only** by `withPlatformAccess` in `@scaleon/database`, used for: login email lookup, organization resolution by slug, platform admin operations, seeds, and platform event queries. Every use is visible in code review and the helper is intentionally explicit.

## 4. Tenant resolution edge cases

| Case | Behaviour |
| --- | --- |
| User belongs to several organizations | Active org stored on session; header switch re-validates membership and updates `sessions.active_organization_id`; API response includes the effective org. |
| User is member but organization suspended | `403 ORGANIZATION_SUSPENDED` (billing suspension handled by M35 middleware) |
| Membership suspended/removed | Immediate `403`; session's active org cleared |
| Invitation accepted | Creates membership; platform-access transaction verifies token, then inserts membership + role assignment |
| Client collaborator | `member_type = client`; only `/api/v1/portal/*` and a whitelisted profile/notification surface allowed; resource-level `client_company_id` filter applied on top of RLS |
| Deleted/archived organization | Soft-deleted (`deleted_at`); all queries return 404 via RLS policy + status check; data retained for export window |

## 5. Cross-tenant rules

- No endpoint accepts `organization_id` in the body as authority; the tenant always comes from the verified session/header context. DTOs with `organizationId` are rejected or ignored.
- Foreign keys to tenant rows: composite safety — services validate referenced entities inside the same `withTenant` transaction, so RLS hides other tenants' rows before the FK check can leak existence.
- IDs are UUIDv7 (non-enumerable); not-found responses are `404`, never `403`, to avoid existence oracles.
- Background jobs carry `organizationId` and always re-enter via `withTenant`; consumers verify the entity still belongs to that org.
- Logs include `organizationId`; PII/secret redaction is mandatory. Cache keys (when caching is added) must be prefixed with `org:<id>:`.

## 6. Testing tenant isolation

In `database/tests/tenant-isolation.test.ts` (runs when `TEST_DATABASE_URL` is set):
1. Create two organizations A and B via `withPlatformAccess` with a department, team and notification each.
2. `withTenant(A)`: reads only A rows; inserting a row for B fails RLS `WITH CHECK`; updating/deleting B rows affects 0 rows.
3. Without context: see nothing; insert fails.
4. `withPlatformAccess`: sees both (explicit bypass works).
5. Audit rows are immutable (UPDATE/DELETE rejected by trigger).

API-level isolation tests (tenant switch, IDOR attempts, client-portal cross-client access) are required from P1 onward per `docs/TESTING_STRATEGY.md`.

## 7. Performance considerations

- Every tenant table's main index starts with `organization_id` (e.g., `(organization_id, created_at desc, id desc)` for lists).
- RLS policy uses `current_setting(..., true)` (STABLE, initPlan-cached per statement).
- Connection pool: transaction-scoped `set_config(..., true)` works with transaction-mode PgBouncer. Keep transactions short; no external HTTP calls inside a tenant transaction (AI, storage, email happen outside or via outbox).

## Prompt 1 implementation status

- **Membership is the only path to tenant data.** The API resolves the active organization from the session's `active_organization_id` or the `x-organization-id` request header; the header value is verified against an active `organization_memberships` row for the authenticated user on every request. Knowing an organization ID is not sufficient (403/404).
- **Switching**: `GET /organizations` lists only organizations the user belongs to; `POST /auth/switch-organization { organizationId }` validates membership and updates the session's active organization. Suspended organizations and suspended memberships are rejected.
- **Tenant-scoped queries**: every organization-owned read/write in the Prompt 1 services is filtered by the resolved `organizationId` from the auth context (never from a body/query parameter), and foreign resources return 404 rather than leaking existence. The database migration keeps forced RLS as a second layer.
- **ScaleOn's own organization** is a normal organization created through the API by its owner; no special tenant is seeded, and the platform super-admin layer is separate from organization roles.
- **Invitations** are bound to the invited email; accepting requires signing in (or registering) with that email; tokens are hashed, single-use and expire after `AUTH_INVITATION_TTL_HOURS`.
- **Tenant isolation tests** in `apps/api/test/platform-core.e2e.test.ts`: organization A cannot read, modify or delete organization B's departments/teams; cross-tenant switch and header access are rejected; audit logs and lists only contain the active organization's records.
