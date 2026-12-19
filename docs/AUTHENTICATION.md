# Authentication Architecture

Decision record: `docs/DECISIONS/ADR-003-authentication-sessions.md`. Implementation: **P1** (`apps/api/src/modules/auth`). Foundational tables exist: `users`, `user_profiles`, `sessions`, `auth_tokens`, `user_auth_accounts`.

## 1. Identity model

| Entity | Purpose |
| --- | --- |
| `users` | Global identity: email (normalised lowercase, unique), `password_hash` (nullable for OAuth-only), `status` (`pending_verification`, `active`, `suspended`, `deactivated`), `platform_role` is NOT stored here (roles are assignments), `email_verified_at`, `last_login_at` |
| `user_profiles` | 1:1 personal details: first/last name, phone, job title, avatar file, locale, timezone, preferences jsonb |
| `sessions` | Server-side sessions: `token_hash` (unique SHA-256), `user_id`, `active_organization_id`, `ip_address`, `user_agent`, `expires_at`, `last_used_at`, `revoked_at`, `revoke_reason` |
| `auth_tokens` | Single-use hashed tokens with purpose: `email_verification`, `password_reset`, `magic_link` (future); `expires_at`, `consumed_at` |
| `user_auth_accounts` | Optional OAuth identities: `provider`, `provider_account_id`, `user_id` (unique per provider+account) |
| `organization_invitations` | Tenant invitations: hashed token, email, role, expiry, status |

`users` is the only global identity. Organization access is always via `organization_memberships` (see `docs/MULTI_TENANCY.md`).

## 2. Registration & verification

1. `POST /api/v1/auth/register` with `{ email, password, fullName }` → creates user `pending_verification`, hashes password with Argon2id, creates `email_verification` token (32 random bytes, stored hashed, 24 h expiry), enqueues verification email.
2. Response is always generic (no account enumeration). Rate-limited per IP and per email hash.
3. `POST /api/v1/auth/verify-email` consumes token (single-use, atomic `UPDATE ... WHERE consumed_at IS NULL`), sets `email_verified_at`, status `active`, optionally creates a personal organization (`organization` onboarding flow) — P1 detail.
4. Users join existing organizations only via invitation accepted with the invited email (case-insensitive match).

## 3. Password policy & hashing

- Minimum 12 characters, maximum 128, reject breached/common patterns via a bundled top-list check (no external API required); allow passphrases and spaces; no forced composition rules.
- Argon2id parameters: memory 19,456 KiB, iterations 2, parallelism 1 (OWASP baseline), calibrated upward if hardware allows; parameters stored with hash string for transparent rehash on next login.
- Password reset: `POST /auth/forgot-password` (always 202) → email link with token (1 h); `POST /auth/reset-password` consumes token, updates hash, **revokes all sessions**, writes audit event.

## 4. Login, sessions & cookies

- `POST /api/v1/auth/login` `{ email, password }` → verify Argon2id (constant-time compare; dummy verify when user missing to equalise timing) → reject `suspended`/`deactivated`.
- Create session: 32+ random bytes token (base64url), store SHA-256 in `sessions.token_hash`, return cookie:
  - Name `scaleon_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` outside local HTTP.
  - Expiry: idle timeout 8 h (sliding, renewal updates `last_used_at`/`expires_at` at most every 5 min), absolute cap 30 days; configurable per org security policy within safe bounds.
- `active_organization_id` is chosen at login if the user has exactly one active membership, otherwise the client calls `POST /auth/switch-organization` (validated membership).
- `POST /api/v1/auth/logout` revokes current session; `POST /api/v1/auth/logout-all` revokes all user sessions.
- `GET /api/v1/auth/me` returns user, active organization, membership, permissions summary.
- CSRF: `SameSite=Lax` cookie + custom header requirement (`X-Requested-With` or non-simple content type) on state-changing requests + Origin check for browser requests. API-only clients (future tokens) use Bearer keys, separately designed in P5.

## 5. Brute-force & abuse protection

- Per-account failure counter with exponential lockout (5 failures → 1 min, doubling to 1 h cap) recorded in audit events; per-IP rate limits on `/auth/*`.
- Login attempts and failures are audited (`auth.login.succeeded`, `auth.login.failed`, `auth.session.revoked`, …) without logging passwords/tokens.
- Generic error messages: "Invalid email or password" for both unknown user and wrong password.

## 6. Account suspension & revocation

Triggers that revoke sessions immediately (or block on next request because every request validates the session row and user status):

- Platform admin suspends user (`users.status = suspended`) or tenant (`organizations.status = suspended`).
- Organization removes/suspends membership.
- Password reset/change, "logout all devices", session revoke from Security Center (M37).
- Email change (future) invalidates sessions.

Session validation on each request: hash cookie → lookup non-revoked, non-expired session → load user `status = active` → load membership for active organization `status = active` → build context. Keep it a single indexed query path; cache permissions per request only.

## 7. OAuth (optional, later)

- Providers configured by env (`OAUTH_GOOGLE_*`, `OAUTH_MICROSOFT_*`); authorization code + PKCE + `state` (hash-stored, single-use, 10 min).
- Email from verified provider may auto-verify matching existing account email only when linking is confirmed by a signed-in user; otherwise creates a new user (or matches verified email per policy).
- OAuth proves identity only; tenant access still requires membership.

## 8. Token security summary

| Token | Entropy | Storage | TTL | Single-use |
| --- | --- | --- | --- | --- |
| Session token (cookie) | 256 bits CSPRNG | SHA-256 hash in DB | 8 h idle / 30 d absolute | No (revocable) |
| Email verification | 256 bits | SHA-256 hash | 24 h | Yes |
| Password reset | 256 bits | SHA-256 hash | 1 h | Yes |
| Invitation | 256 bits | SHA-256 hash | 7 days (configurable) | Yes |
| ICS calendar feed | 256 bits | SHA-256 hash | Until revoked | No (revocable) |

No token is ever logged, returned in JSON bodies (except the single email link to the user), or stored in plaintext.

## 9. Client portal authentication

- Same login; membership `member_type = client`; API guard restricts client members to the portal surface; portal resource scoping is enforced in portal services (`client_company_id` / project membership).
- Clients cannot use platform or internal endpoints even if a permission were mis-assigned (route-level member-type guard).

## 10. Tests required (P1)

- Registration/verification/reset flows with token expiry and single-use.
- Password hashing parameters and timing-equalised unknown user login.
- Session expiry (idle + absolute), revocation on password change/logout-all, suspension blocking.
- Cookie flags; CSRF header/origin checks.
- Enumeration resistance (identical responses).
- Audit events emitted for all auth events.
