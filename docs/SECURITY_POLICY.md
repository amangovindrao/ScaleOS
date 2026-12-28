# Security Policy & Threat Model

Baseline for ScaleOn OS, aligned with OWASP ASVS 4.0 Level 2 and OWASP Top 10 (2021). This policy applies to every module and to the AI assistant.

## 1. Security principles

1. **Least privilege** — users, roles, services and database access get the minimum required; platform staff access is explicit and audited.
2. **Defence in depth** — application authorization + forced PostgreSQL RLS + validation + logging; never one control alone.
3. **Secure defaults** — deny by default, closed CORS, secure cookie flags, strict validation, short-lived tokens.
4. **Never trust input** — every request body/query/header validated with zod (strict objects); AI model output is untrusted too.
5. **No secrets in code/logs** — env/Vault only; redaction in logs, audit and error payloads.
6. **Fail closed for security/financial actions** — if audit write fails inside a sensitive transaction, the transaction fails.
7. **Honest, non-enumerating errors** — 404 for inaccessible resources, generic auth errors.

## 2. Threat model (STRIDE summary)

| Threat | Examples | Controls |
| --- | --- | --- |
| **Spoofing** | Stolen session cookie, credential stuffing, forged webhooks | HttpOnly/Secure/SameSite cookies, opaque sessions hashed at rest, Argon2id, rate limits + lockout, webhook signature verification, OAuth PKCE/state |
| **Tampering** | IDOR via body `organizationId`, mass assignment, tampered prices/amounts, replay of payments webhooks | Tenant id only from context; zod strict schemas; server-side price/total recomputation; idempotency keys + `integration_webhook_events` dedupe; optimistic concurrency |
| **Repudiation** | "I didn't approve that invoice / delete that file" | Append-only immutable `audit_events` in the same transaction, actor/IP/requestId, AI tool execution rows |
| **Information disclosure** | Cross-tenant read, client seeing other clients, secrets in logs, signed URL sharing | RLS forced, portal resource scoping, redaction, short-lived signed URLs, no existence leaks (404) |
| **Denial of service** | Burst traffic, huge uploads, expensive reports, workflow loops, prompt floods | Rate limiting per IP/user/org, request size limits, pagination caps, statement/lock timeouts, queue-based heavy work, workflow step/depth caps, AI quotas |
| **Elevation of privilege** | Self-assigning roles, last-owner removal, client user reaching internal routes, support impersonation misuse | Permission checks in service layer, last-owner guard, `member_type = client` route guard, platform guard separate, time-boxed audited support access |
| **Prompt injection / AI abuse** | Malicious text in notes/emails/docs instructing the model to exfiltrate or delete | Tools are typed + permission-checked + confirmation-gated; untrusted content delimited; no raw SQL; per-user tenant context; audit of every tool call |

## 3. Authentication & session security

See `docs/AUTHENTICATION.md`. Key rules: Argon2id passwords, 256-bit opaque session tokens stored hashed, 8 h idle / 30 d absolute expiry, immediate revocation on suspension/password change, CSRF header+origin checks, account enumeration resistance, optional OAuth with PKCE.

## 4. Authorization & tenant isolation

See `docs/MULTI_TENANCY.md` and `docs/AUTHORIZATION_AND_RBAC.md`. Key rules: deny-by-default permission guards on every route (startup reflection test in P1), service-layer checks, forced RLS, resource scoping for client/employee roles, platform endpoints isolated.

## 5. Input validation & output encoding

- zod strict schemas at every boundary (body, query, params, headers); max lengths, enums, uuid formats.
- Output encoding handled by React; no `dangerouslySetInnerHTML` with user content. Rich text (KB, email templates, landing pages) sanitized server-side with an allowlist.
- File uploads: size caps from entitlements, MIME allowlist + magic-byte verification, never executable, served from separate storage origin or via signed URL, `Content-Disposition: attachment` for non-image types, `X-Content-Type-Options: nosniff`.
- SQL: Prisma parameterised queries; `$queryRaw` only with `Prisma.sql` tagged templates — never string interpolation with user input.

## 6. Web & API hardening

- Helmet secure headers (CSP for web pages, HSTS at proxy, `X-Frame-Options`/frame-ancestors, referrer policy).
- CORS allowlist from env (`CORS_ORIGINS`); browser uses same-origin proxy so CORS is typically unnecessary.
- Rate limits: global + stricter buckets for auth, public forms, file upload, AI/voice, webhooks.
- Request body size limits (JSON 1 MB default; uploads via storage flow, not JSON).
- Pagination limit cap 100; query complexity limits; timeouts on all outbound calls (default 5–10 s) with bounded retries + jitter for idempotent calls only.
- SSRF protection for user-supplied URLs (integration webhooks, landing page remote images): deny private/link-local/loopback/metadata ranges, follow no redirects across schemes, resolve-then-check.
- Error responses never include stack traces, SQL, or internal paths in production.

## 7. Secrets & cryptography

- Secrets only via environment variables / secret manager (`{{vault.NAME}}` style in ML AI Code deployments); `.env` is git-ignored; `.env.example` lists names without values.
- Integration credentials encrypted at rest (AES-256-GCM envelope encryption with `APP_ENCRYPTION_KEY`, 32-byte base64 key generated with `openssl rand -base64 32`) or stored in secret manager referenced by `secret_ref`. API returns only masked hints.
- Passwords Argon2id; tokens SHA-256; TLS everywhere outside localhost.
- No custom cryptography.

## 8. Data protection & privacy

- Collect minimum PII; compensation, payroll prep and candidate data restricted by permissions and audited on access where required.
- Data export (org owner) and deletion workflows per retention policy; soft delete with defined hard-delete timelines; backups encrypted.
- Logs redact: `password`, `token`, `cookie`, `authorization`, `secret`, `apiKey`, bank details, full card numbers (never stored), and free-text chat/AI message content is not logged.
- AI: only authorized tool results enter prompts; no cross-tenant content; org-level AI retention setting; no training on customer data by default.

## 9. Auditing & monitoring

See `docs/AUDIT_LOGGING.md`. Security events are audited; alerts on spikes of failed logins, permission denials, platform access, queue dead-letters.

## 10. Dependency & supply-chain security

- `pnpm audit` in CI (non-blocking report initially, blocking on high/critical with fix available); lockfile committed; Dependabot/renovate recommended.
- Only permissive/OSI licences (`docs/OPEN_SOURCE_POLICY.md`).
- Docker images pinned to major/minor, run as non-root, minimal base.
- No postinstall scripts from untrusted packages (pnpm `onlyBuiltDependencies` allowlist).

## 11. Secure SDLC & incident response

- Security checklist in every PR template (authz, tenant scope, validation, audit, secrets, tests).
- Threat model updated when adding external integrations, file handling or AI tools.
- Incident response: detect (logs/alert) → contain (revoke sessions, rotate keys, disable connector) → eradicate → recover → blameless postmortem within 5 days with action items.
- Vulnerability disclosure: `SECURITY.md` at repository root (to add when public) with a contact address configured via platform settings.

## 12. Security testing requirements

- Unit/integration: authz matrix, tenant isolation, validation errors, rate-limit behaviour, webhook signatures, upload checks.
- Static: ESLint security rules, `pnpm audit`, secret scanning in CI (gitleaks or equivalent) once repo is hosted.
- E2E: IDOR probes (change IDs across tenants), privilege escalation attempts, cookie flag assertions.
- Pre-release: dependency audit, manual OWASP Top 10 walkthrough for new modules.

## Prompt 1 security controls implemented

- Passwords hashed with scrypt (per-password random salt); never logged or returned.
- Session tokens are opaque 256-bit random values; only SHA-256 hashes are stored; `HttpOnly`, `SameSite=Lax`, `Secure` in production (`AUTH_COOKIE_SECURE=true`).
- Same-origin enforcement for state-changing requests (`Origin` header allow-list) — CSRF protection without a separate token.
- Login rate limiting (10/min per IP), forgot-password (5/min), register (10/min) via `@nestjs/throttler`; per-account exponential lockout.
- Password reset and invitation tokens are hashed, single-use, expiring.
- Privilege escalation guard: a user cannot assign a role or permission they do not hold; last organization owner is protected.
- Platform Super Admin exists only via the `pnpm platform:bootstrap` CLI; registration always creates a regular user with no platform role and no organization.
- Tenant isolation enforced by membership checks on every request and by organization-filtered queries.
- Audit events recorded for authentication, organization, membership, role, department, team, integration, subscription and platform-admin actions; passwords and tokens are excluded.
- Setup security headers via Helmet; `x-powered-by` disabled; `trust proxy` configurable for correct client IPs behind a proxy.

Not yet implemented / external configuration required: email delivery (`EMAIL_PROVIDER=resend` + `RESEND_API_KEY`), email verification, MFA, SSO/OAuth, support impersonation (deliberately not built), scoped (department/team-level) permission evaluation in domain services, file storage for avatars (avatars are stored as validated data URLs in the database, 1 MB cap).
