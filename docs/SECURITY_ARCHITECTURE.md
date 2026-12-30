# Security architecture

Implements sections 6, 12 and 13 of `dual_panel_plan_v2.md`. Each control lists the test that proves it.

## 1. Database logins

| Login | Group roles | Used by | Can bypass row-level security |
| --- | --- | --- | --- |
| owner | owns tables; member of `scaleos_rls_bypass` | migrations, seeds, `pnpm owner:create` | Yes (via `app.bypass_rls`) |
| app | `scaleos_rw` | every API and worker request (`DB_CLIENT`) | **No** |
| platform | `scaleos_rw`, `scaleos_rls_bypass` | the reviewed cross-tenant paths below (`PLATFORM_DB_CLIENT`) | Yes |
| console | `scaleos_console_ro`, `scaleos_rls_bypass` | Owner Console API (account and usage data only) | Yes, read-limited |

Settings: `DATABASE_URL` (owner, migrations), `DATABASE_URL_APP`, `DATABASE_URL_PLATFORM`, `DATABASE_URL_CONSOLE`. In production the API refuses to start without the app and platform URLs. In development both fall back to `DATABASE_URL`.

Never run the API as a PostgreSQL superuser: superusers ignore row-level security even when it is forced. The Docker dev database user is a superuser, so isolation is only proven on the test cluster (`node scripts/test-db.mjs init`).

## 2. Tenant isolation

- Every table with an `organization_id` column has row-level security enabled **and forced**, with a policy matching `app.current_org_id`, set per transaction by `withTenant`.
- Migration `20261229000100_security_db_roles` adds a RESTRICTIVE `*_bypass_guard` policy to every such table: `app.bypass_rls = 'on'` only works for logins in `scaleos_rls_bypass`. The app login setting it gets nothing.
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
| `auth/auth.service.ts` | 15 | Register, login, lockout check, sessions, password reset, workspace switch |
| `auth/mfa-security.service.ts` | 1 | Audit MFA and passkey changes (user-level) |
| `audit/audit.service.ts` | 1 | Audit events with no workspace (login, logout) |
| `members/members.service.ts` | 2 | Find and accept an invitation by token |
| `organizations/organizations.service.ts` | 2 | Create a workspace; list the caller's workspaces |
| `platform/platform.service.ts` | 6 | In-app platform admin (to be retired for the Owner Console) |
| `subscriptions/subscriptions.service.ts` | 3 | Plan catalogue and plan assignment |
| `users/users.service.ts` | 5 | The user's own profile and avatar |
| `finance/gateways.service.ts` | 1 | Payment webhook: workspace from the connection id |
| `hr/recruitment.service.ts` | 1 | Public career portal: workspace from a portal key |

Outside the API, the worker (`database/src/jobs/runner.ts`) uses the platform login twice: to claim due jobs and to find workspaces with reminders on. Each job then runs as the app login inside its own workspace.

## 4. Deny by default

Every route declares exactly one access policy, and every workspace route declares a feature:

| Decorator | Meaning |
| --- | --- |
| `@Public()` | No login. 20 routes: health, system info, register, login, MFA verify, passkey login, password reset, invitation view/accept, payment webhook, public career portal and the five client-link routes. |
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
- All five limits are enforced: seats (invite and accept; guests excluded), active clients, active projects, storage (files and lead attachments) and AI requests per calendar month (UTC). The AI counter is kept apart from sessions, so deleting a session does not reset it.
- Public routes that act for a workspace (client links, career portal) check workspace status and features in their services. AI tools refuse to read a module whose feature is off. Payment webhooks are still accepted, because they record money already taken.
- Migration `20261229000700_money_flow` stops the app login from writing subscriptions and entitlements, and blocks `TRUNCATE` on `audit_events`.
- Results are cached for `FEATURE_CACHE_TTL_MS` (default 10 s) per API process, so a change in the Owner Console takes effect within that time.
- The web app reads `GET /organizations/current/entitlements`, which uses the same `FeatureService` decision, and hides menu and New items whose feature is off.

**Proved by** `apps/api/test/feature-gating.e2e.test.ts`: plan defaults per workspace type; features outside the plan return `403 FEATURE_NOT_ENTITLED`; global off blocks every workspace and beats a workspace override, and the data is still there afterwards; a plan change affects only that plan; workspace overrides turn features on and off and expire; seat and project limits return `403 LIMIT_REACHED`; workspace-type change rules and audit. `apps/api/test/deny-by-default.test.ts` also unit-tests the resolution order.

## 6. Sessions, CSRF, cookies, rate limits and headers

| Control | Implementation | Proved by |
| --- | --- | --- |
| CSRF | Every state-changing request made with a live session must send `x-csrf-token`, an HMAC of that session's stored hash (`csrfTokenFor`). The web app gets it from `/auth/me` or the login response and keeps it **in memory only**. A foreign `Origin` is refused as before. | `session-security.e2e.test.ts`: missing, wrong and other-session tokens are refused; reads need none; foreign Origin refused |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Path=/`; over HTTPS with no cookie domain it is `Secure` and named `__Host-scaleos_session`, so subdomains cannot set or overwrite it. | cookie flag tests (HTTP and HTTPS) |
| Idle timeout | A session unused for `AUTH_SESSION_IDLE_MINUTES` (default 720) is revoked with reason `idle_timeout`; absolute lifetime stays `AUTH_SESSION_TTL_HOURS` (168). | idle test |
| Session list and revoke | `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/logout-all`; responses never include token or password hashes. | sessions test, no-hash test |
| Rate limits | Global limit plus explicit limits on every public route: register/login/reset (5–10/min), invitation view (30) and accept (10), payment webhook (120), career portal list (60) and apply (5). | repeated logins return 429 |
| API headers | Helmet: CSP `default-src 'self'`, HSTS, `nosniff`, no `x-powered-by`. Tests boot the API with the same `configureApp` as production. | headers test |
| Web headers | `src/proxy.ts` sets a CSP with a fresh nonce per request (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`); `next.config.ts` adds `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP/CORP, and HSTS in production. Pages render per request so the nonce can be applied. Development additionally allows `unsafe-eval` and inline `<style>` for the Next.js dev overlay. | `apps/web/src/lib/csp.test.ts`, `apps/web/e2e/security-headers.spec.ts` (no CSP violations on any page, new nonce per request) |

`TRUST_PROXY=true` trusts exactly one proxy hop. Put a reverse proxy in front that sets `X-Forwarded-For`; the Next.js rewrite does not add one.

Gap: rate-limit counters are in memory per API process. With more than one API instance, use a shared store (Valkey) for the throttler.

## 7. Known gaps (tracked, not hidden)

- The Prisma schema and migrations still differ on 64 foreign keys, 7 indexes and 20 index names (no column or type differences). Do not run `prisma migrate dev` against a real database until this is reconciled. 47 enum names were mapped in this change, which fixed projects, tasks, HR and sales queries that failed against a migrated database.
- The in-app platform admin still exists beside the Owner Console.
- MFA is optional for workspace users.
- The `client_collaborator` role is limited to reading projects the person belongs to, with client-visible items only. It cannot yet be tied to one client, and no portal screens exist for it. Before this change it could read every invoice, client and proposal in the workspace.

The Owner Console is described in [OWNER_CONSOLE.md](OWNER_CONSOLE.md), and client links, signatures and payments in [MONEY_FLOW.md](MONEY_FLOW.md).

## 8. Multi-factor authentication, passkeys and safe uploads

### MFA and passkeys

MFA is opt-in per user. Accounts without it sign in exactly as before. The tables from migration `20261229000600_mfa_passkeys` are user-level identity tables like `sessions` (no `organization_id`); the Owner Console login has no access to them.

| Control | Implementation |
| --- | --- |
| TOTP | RFC 6238 (SHA-1, 6 digits, 30 s, one step of drift) on `node:crypto` in `auth/totp.ts`. The secret is encrypted with `CredentialCryptoService` and bound to the user id. Enrolment is unavailable without `APP_ENCRYPTION_KEY`. |
| Replay | The last accepted time step is stored; that step and earlier ones are refused. |
| Recovery codes | Ten 80-bit codes, stored as SHA-256 hashes, each usable once. |
| Enrolment | Needs the current password. The pending secret expires after 15 minutes and only the same session can confirm it. Enabling MFA revokes every other session. |
| Sign-in | After a correct password, `POST /auth/login` returns `{ mfaRequired, mfaToken, methods }` and no cookie. `POST /auth/mfa/verify` exchanges the token (5 minutes, hashed, single use) and a code for a session. |
| Attempt limits | 5 wrong codes void a challenge (`MFA_CHALLENGE_MAX_ATTEMPTS`). 10 across all challenges lock the user's second factor for 15 minutes, doubling up to 24 hours (`MFA_USER_MAX_ATTEMPTS`, `MFA_LOCKOUT_MINUTES`). Counters live in `user_auth_lockouts` and checks for one user are serialised by a row lock. |
| Password reset | Never removes MFA or clears its lockout. Challenges are bound to the password hash, so a reset or change voids pending ones. |
| Re-authentication | Disabling MFA and replacing recovery codes need the password and a second factor. Adding a passkey needs the password, plus a second factor when MFA is on. Removing a passkey needs the password. Five wrong passwords lock these checks. |
| Passkeys | `@simplewebauthn/server`. Discoverable credentials, user verification required, challenges deleted before checking, user handle and signature counter verified. The RP id and origin come from `APP_WEB_URL`; `WEBAUTHN_RP_ID` overrides the id. A verified passkey counts as multi-factor and signs in directly. |
| Audit | Every change is written without a workspace through one helper in `auth/mfa-security.service.ts`. |

**Proved by** `apps/api/test/totp.test.ts` and `apps/api/test/mfa.e2e.test.ts`.

### Safe uploads

`apps/api/src/files/upload-safety.ts` checks workspace files, lead attachments and avatars:

- Allowlist of PDF, PNG, JPEG, GIF, WebP, text, CSV, Office documents and ZIP, up to 5 MB (avatars: images up to 2 MB).
- Magic bytes must match the declared type. Executables, HTML, SVG and script content are refused. Text must be valid UTF-8 without NUL.
- Archives are inflated within a 100 MB budget; path traversal, encryption, programs and macros are refused. The XLSX import parser caps decompression at 40 MB.
- File names are reduced to a safe base name. Stored objects use random keys under `UPLOAD_DIR`.
- With `CLAMAV_HOST` set, every upload is scanned over clamd INSTREAM. If the scanner gives no clean answer the upload fails with 503.
- Downloads send `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
- `/files` needs `delivery.files.*`, the `delivery.projects` feature and an internal membership, runs inside `withTenant`, and audits uploads, downloads and deletes. `limit.storage_mb` covers files and lead attachments together.

**Proved by** `apps/api/test/upload-safety.test.ts` and `apps/api/test/uploads.e2e.test.ts`.

Gaps: there is no self-service recovery for someone who loses both the authenticator and every recovery code; MFA audit events are written just after the change commits; storage is local disk only; simultaneous uploads can overshoot the storage limit slightly.
