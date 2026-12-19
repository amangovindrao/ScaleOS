# ADR-002: Multi-tenancy via shared schema with organization_id + PostgreSQL RLS

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Every tenant is an agency (organization). Data must never leak across organizations. Tenants range from ~5-person studios to 200-person agencies; pricing should allow many small tenants on shared infrastructure. Platform staff need controlled cross-tenant administration. Requirements: strong isolation, low cost per tenant, simple migrations, testable guarantees.

## Options

| Option | Isolation | Cost / ops | Migration & schema evolution | Noisy-neighbour | Best for |
| --- | --- | --- | --- | --- | --- |
| **A. Shared database, shared schema, `organization_id` on every tenant row + PostgreSQL Row-Level Security (forced) + application scoping** | Logical isolation enforced at two layers (app + DB); proven by isolation tests | Lowest; one connection pool, one migration run | Single schema migration for all tenants | Possible — mitigated by connection limits, statement timeouts, per-tenant rate limits | SaaS with many tenants and moderate data per tenant |
| B. Schema per tenant | Stronger logical separation; per-tenant backup possible | High: thousands of schemas → migration fan-out, connection pool explosion, slow `information_schema` | Migrations must run N times; drift risk | Moderate | Few dozen large enterprises |
| C. Database (or dedicated instance) per tenant | Strongest isolation | Highest cost/ops; provisioning automation required | Per-DB rollout orchestration | None | Regulated enterprise contracts |
| D. App-level filtering only (no RLS) | None below app code | Lowest | Simple | High | — rejected: a single missing `where` leaks data |

## Decision

Choose **A**:

1. Every tenant-owned table has `organization_id uuid not null` (or nullable only for platform-scoped rows) with an index leading with `organization_id`.
2. Every such table has PostgreSQL RLS **enabled and forced** (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) with a policy comparing `organization_id` to `nullif(current_setting('app.current_org_id', true), '')::uuid`, plus an explicit bypass GUC (`app.bypass_rls = 'on'`) used only by the `withPlatformAccess` helper for login lookup, platform admin, seeds and migrations.
3. Application code always executes tenant queries inside `withTenant(prisma, organizationId, fn)` which sets the GUC with `set_config('app.current_org_id', $1, true)` (transaction-local) before any query.
4. Application-level authorization (`TenantContext` + permission guard) remains mandatory; RLS is defence in depth, not a replacement.
5. Global catalog tables (users, permissions, features, platform settings) have no RLS; memberships link users to organizations.
6. Enterprise tier future path: the same schema can be deployed per dedicated database/cluster without code changes (the connection string is the only difference) — a hybrid model.

## Consequences

- One migration run per release; cheap onboarding of new organizations.
- Tenant isolation is tested at the database layer (org A/B fixtures, privileged access rejected) and, from P1, at API level.
- Platform queries must consciously opt into `withPlatformAccess`; this is code-review visible, logged and limited to named foundation services.
- Connection pooling (PgBouncer) is required in production because `set_config` is transaction-scoped (compatible with transaction pooling).
- Very large tenants are handled by partitioning hot tables by `organization_id`/time if needed, or the dedicated-database hybrid path.
