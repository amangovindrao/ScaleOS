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

## 4. Deny by default

Every route declares exactly one access policy, and every workspace route declares a feature:

| Decorator | Meaning |
| --- | --- |
| `@Public()` | No login. 12 routes: health, system info, register, login, password reset, invitation view/accept, payment webhook, public career portal. |
| `@OrganizationOptional()` | Signed in; no workspace needed (own profile, sessions, workspace list). |
| `@MemberAccess()` | Any active member of the current workspace. |
| `@RequirePermissions(...)` | Workspace member with these permissions. |
| `@RequirePlatformPermissions(...)` | In-app platform admin (to be retired for the Owner Console). |
| `@RequireFeature(...)` / `@CoreFeature()` | Required on every `MemberAccess`/`RequirePermissions` route. |

The `AuthGuard` refuses a route with no access policy (`This route has no access policy`) or a workspace route with no feature policy, before reading the session. `FeatureGuard` then checks the features.

**Proved by** `apps/api/test/route-policy.test.ts` (static: all 350+ routes, the public list is fixed, every feature key exists) and `apps/api/test/deny-by-default.test.ts` (runtime: the real guard refuses an undeclared route and a workspace route without a feature).

## 5. Workspace type, features, plans and limits

- `organizations.workspace_type` (`freelancer` | `agency`, default `agency`) picks the UI panel only. It is set at onboarding, backfilled from the old `business_type = 'freelancer'` answer, and changed through `POST /organizations/current/workspace-type` (permission `platform.organization.manage`, audited). Freelancer to agency always works; agency to freelancer is refused while more than one internal member is active.
- Feature keys and limits live in `packages/types/src/features.ts` (shared by API, web and Owner Console). Plans are in `database/src/plan-catalog.ts`: Freelancer Free, Freelancer Pro, Agency Starter, Agency Growth, Agency Scale, and a hidden **Legacy (all features)** plan that keeps workspaces created before plans existed exactly as they were. Feature sets, limits and prices are starting values for the Owner Console; prices are 0 until billing ships.
- Resolution (`FeatureService`, section 12 of the plan): **global off > workspace override (unexpired) > plan > feature default**. Turning a feature off blocks the API and hides the menu item; it never deletes data.
- Limits enforced today: seats (invite and accept; guests excluded) and active projects. Active clients are enforced when the clients API lands. Storage and AI requests are catalogued but not yet enforced.
- Results are cached for `FEATURE_CACHE_TTL_MS` (default 10 s) per API process, so a change in the Owner Console takes effect within that time.
- The web app reads `GET /organizations/current/entitlements`, which uses the same `FeatureService` decision, and hides menu and New items whose feature is off.

**Proved by** `apps/api/test/feature-gating.e2e.test.ts`: plan defaults per workspace type; features outside the plan return `403 FEATURE_NOT_ENTITLED`; global off blocks every workspace and beats a workspace override, and the data is still there afterwards; a plan change affects only that plan; workspace overrides turn features on and off and expire; seat and project limits return `403 LIMIT_REACHED`; workspace-type change rules and audit. `apps/api/test/deny-by-default.test.ts` also unit-tests the resolution order.

## 6. Sessions, CSRF, cookies, rate limits and headers

| Control | Implementation | Proved by |
| --- | --- | --- |
| CSRF | Every state-changing request made with a live session must send `x-csrf-token`, an HMAC of that session's stored hash (`csrfTokenFor`). The web app gets it from `/auth/me` or the login response and keeps it **in memory only**. A foreign `Origin` is refused as before. | `session-security.e2e.test.ts`: missing, wrong and other-session tokens are refused; reads need none; foreign Origin refused |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Path=/`; over HTTPS with no cookie domain it is `Secure` and named `__Host-scaleon_session`, so subdomains cannot set or overwrite it. | cookie flag tests (HTTP and HTTPS) |
| Idle timeout | A session unused for `AUTH_SESSION_IDLE_MINUTES` (default 720) is revoked with reason `idle_timeout`; absolute lifetime stays `AUTH_SESSION_TTL_HOURS` (168). | idle test |
| Session list and revoke | `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/logout-all`; responses never include token or password hashes. | sessions test, no-hash test |
| Rate limits | Global limit plus explicit limits on every public route: register/login/reset (5–10/min), invitation view (30) and accept (10), payment webhook (120), career portal list (60) and apply (5). | repeated logins return 429 |
| API headers | Helmet: CSP `default-src 'self'`, HSTS, `nosniff`, no `x-powered-by`. Tests boot the API with the same `configureApp` as production. | headers test |
| Web headers | `src/proxy.ts` sets a CSP with a fresh nonce per request (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`); `next.config.ts` adds `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP/CORP, and HSTS in production. Pages render per request so the nonce can be applied. Development additionally allows `unsafe-eval` and inline `<style>` for the Next.js dev overlay. | `apps/web/src/lib/csp.test.ts`, `apps/web/e2e/security-headers.spec.ts` (no CSP violations on any page, new nonce per request) |

Gap: rate-limit counters are in memory per API process. With more than one API instance, use a shared store (Valkey) for the throttler.

## 7. Known gaps (tracked, not hidden)

- The Prisma schema and migrations still differ on 64 foreign keys, 7 indexes and 20 index names (no column or type differences). Do not run `prisma migrate dev` against a real database until this is reconciled. 47 enum names were mapped in this change, which fixed projects, tasks, HR and sales queries that failed against a migrated database.
