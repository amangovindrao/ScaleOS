# Security architecture

Implements sections 6, 12 and 13 of `dual_panel_plan_v2.md`. Each control lists the test that proves it.

## 1. Database logins

| Login | Group roles | Used by | Can bypass row-level security |
| --- | --- | --- | --- |
| owner | owns tables; member of `scaleon_rls_bypass` | migrations, seeds, `pnpm owner:create` | Yes (via `app.bypass_rls`) |
| app | `scaleon_rw` | every API and worker request (`DB_CLIENT`) | **No** |
| platform | `scaleon_rw`, `scaleon_rls_bypass` | the reviewed cross-tenant paths below (`PLATFORM_DB_CLIENT`) | Yes |
| console | `scaleon_console_ro`, `scaleon_rls_bypass` | Owner Console API (account and usage data only) | Yes, read-limited |

Settings: `DATABASE_URL` (owner, migrations), `DATABASE_URL_APP`, `DATABASE_URL_PLATFORM`, `DATABASE_URL_CONSOLE`. In production the API refuses to start without the app and platform URLs. In development both fall back to `DATABASE_URL`.

Never run the API as a PostgreSQL superuser: superusers ignore row-level security even when it is forced. The Docker dev database user is a superuser, so isolation is only proven on the test cluster (`node scripts/test-db.mjs init`).

## 2. Tenant isolation

- Every table with an `organization_id` column has row-level security enabled **and forced**, with a policy matching `app.current_org_id`, set per transaction by `withTenant`.
- Migration `20261229000100_security_db_roles` adds a RESTRICTIVE `*_bypass_guard` policy to every such table: `app.bypass_rls = 'on'` only works for logins in `scaleon_rls_bypass`. The app login setting it gets nothing.
- Migrations `20261229000200` and `20261229000300` add 175 tenant-scoped foreign keys, `(organization_id, x_id) -> (organization_id, id)`. Plain foreign keys ignore row-level security, so before this a record in workspace B could point at workspace A's client or project.
- Grants: the app login has read/write on application tables only. It cannot update, delete or truncate `audit_events`, cannot change the feature/plan catalogue, cannot read migration history, and owns no tables (so it cannot disable row-level security or drop policies).

**Proved by** `apps/api/test/tenant-isolation.e2e.test.ts` (run as the app login, both workspaces with real data):
- no table shows another workspace's rows; none can be updated, deleted or moved across workspaces;
- no rows are visible without a workspace context; the bypass flag does nothing for the app login;
- positive control: the platform login can bypass;
- the app login cannot disable RLS, drop a policy, change role, edit the audit log, truncate, or change the catalogue;
- API: workspace B gets 403/404 for A's ids on read, change and delete routes; A's rows are unchanged afterwards; B's lists never contain A's ids; naming A in `x-organization-id` is refused; linking B's records to A's client, project or department is refused with a 4xx (never a 500).

## 3. Cross-tenant code paths

Only these files may use `withPlatformAccess` (enforced by `apps/api/test/platform-bypass-allowlist.test.ts`):

| File | Calls | Why |
| --- | --- | --- |
| `auth/auth.guard.ts` | 1 | Resolve the signed-in user's memberships before a workspace is known |
| `auth/auth.service.ts` | 14 | Register, login, sessions, password reset, workspace switch |
| `audit/audit.service.ts` | 1 | Audit events with no workspace (login, logout) |
| `members/members.service.ts` | 2 | Find and accept an invitation by token |
| `organizations/organizations.service.ts` | 2 | Create a workspace; list the caller's workspaces |
| `platform/platform.service.ts` | 6 | In-app platform admin (to be retired for the Owner Console) |
| `subscriptions/subscriptions.service.ts` | 3 | Plan catalogue and plan assignment |
| `users/users.service.ts` | 5 | The user's own profile and avatar |
| `finance/gateways.service.ts` | 1 | Payment webhook: workspace from the connection id |
| `hr/recruitment.service.ts` | 1 | Public career portal: workspace from a portal key |

## 4. Known gaps (tracked, not hidden)

- The Prisma schema and migrations still differ on 64 foreign keys, 7 indexes and 20 index names (no column or type differences). Do not run `prisma migrate dev` against a real database until this is reconciled. 47 enum names were mapped in this change, which fixed projects, tasks, HR and sales queries that failed against a migrated database.
