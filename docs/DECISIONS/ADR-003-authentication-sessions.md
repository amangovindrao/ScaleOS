# ADR-003: Authentication with opaque server-side sessions and Argon2id

- **Status:** Accepted (implementation scheduled in P1)
- **Date:** 2026-12-20

## Context

Users sign in with email + password and may optionally link OAuth accounts. The app is a multi-tenant SaaS with a separate client portal, optional client collaboration, mobile browsers, and a strict requirement: **sessions must be revocable immediately** (account suspension, password change, "logout everywhere", role/tenant changes). ScaleOn OS has its own organization/membership/RBAC model; any auth library that owns organizations would duplicate or conflict with it.

## Options

| Option | Session model | Revocation | Fit with our tenancy/RBAC | Maintenance / risk |
| --- | --- | --- | --- | --- |
| **A. First-party auth module in NestJS**: Argon2id password hashes, opaque 256-bit random session tokens stored as SHA-256 hash in `sessions`, HTTP-only cookie | Server-side, DB-backed | Immediate (delete/revoke row) | Complete: users/sessions tables are ours; memberships and roles untouched | Moderate code to own, but small surface and standard primitives |
| B. Better Auth / lucia-style library | Server-side sessions | Immediate | Library's organization plugin duplicates organizations/members/roles — two sources of truth or fighting the library | Adds dependency updates but battle-tested auth flows |
| C. Auth.js (NextAuth) with JWT sessions | JWT (DB sessions optional) | JWT revocation hard unless DB lookup per request | Auth lives in Next.js while API is NestJS — split ownership, cookie/proxy complexity | Common, but awkward split |
| D. Build/buy hosted identity (Auth0, Clerk, Cognito) | Vendor-managed | Vendor tools | Needs mapping to our tenancy | Paid/vendor lock-in; violates free-first constraint |

## Decision

Choose **A**, implemented in Prompt 1 inside the API (`AuthModule`):

- **Passwords:** Argon2id (`@node-rs/argon2` or equivalent maintained binding; parameters calibrated against OWASP guidance, memory ≥ 19 MiB, iterations ≥ 2, parallelism 1, rehash on login when parameters change). No password ever logged or stored reversibly.
- **Sessions:** opaque token (≥ 256 bits from CSPRNG), only SHA-256 hash stored in `sessions.token_hash`; cookie `scaleon_session` with `HttpOnly`, `Secure` (non-local), `SameSite=Lax`, path `/`, expiry aligned with DB `expires_at`; sliding renewal with absolute cap. Session row stores `active_organization_id`, IP, user agent, `last_used_at`, `revoked_at`.
- **Revocation:** logout deletes/revokes session; password reset/change revokes all other sessions; suspension (`users.status` or membership `status`) blocks requests immediately; organisation switch validates active membership.
- **Sign-up & verification:** email verification token (hashed, single-use, expiring) in `auth_tokens`; password reset via same table with purpose discriminator; generic responses to avoid account enumeration.
- **Brute-force protection:** per-account + per-IP rate limits, temporary lockout with exponential backoff, audit events for failures.
- **OAuth (optional, later):** `oauth_accounts` table links provider identity to a user; PKCE + state; OAuth only proves identity — organization access still requires membership/invitation.
- **Client portal:** same identity and session mechanism; `organization_memberships.member_type = client` restricts API surface to `/api/v1/portal/*` and resource scoping.

## Consequences

- Full control over revocation, tenant switching and audit; no external auth dependency.
- We own the security-critical code; mitigated by framework-free helpers, extensive tests (token hashing, expiry, revocation, lockout), and adherence to OWASP ASVS.
- `sessions` and `auth_tokens` are foundational tables created in this setup.
- Future MFA (TOTP/WebAuthn) fits in the same module without schema upheaval (add `user_mfa_factors`).
