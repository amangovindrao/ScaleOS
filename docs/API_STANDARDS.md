# API Standards

Decision record: `docs/DECISIONS/ADR-007-rest-api-standards.md`. Implemented foundation: error envelope, request-id middleware, validation pipe, security headers, rate limiting, health endpoints, system info endpoint (`apps/api`).

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Base URL | `/api/v1` (version in path) |
| Format | JSON, UTF-8; `Content-Type: application/json` |
| Naming | camelCase JSON fields; kebab-case multi-word path segments (`/time-entries`); plural nouns |
| IDs | UUIDv7 strings |
| Timestamps | ISO 8601 UTC with milliseconds (`2026-12-20T09:15:30.123Z`); client renders in org/user timezone |
| Money | string decimal or integer minor units per schema; `{ "amount": "1250.50", "currency": "INR" }` — never floats |
| Enums | UPPER_SNAKE_CASE strings in JSON (mapped to snake_case in DB) |
| Actions | `POST /resources/:id/<verb>` (e.g., `/invoices/:id/issue`) |
| Bulk | explicit endpoints (`/bulk`), max 100 items per call unless async job |
| Nullability | omitted vs null documented per schema; PATCH semantics (partial) |

## 2. Request headers

| Header | Purpose |
| --- | --- |
| `Cookie: scaleos_session=…` | Session auth |
| `X-Organization-Id` | Active organization selection (validated against membership). Optional if session already has an active org. |
| `X-Request-Id` | Optional client correlation id (UUID); generated if absent; echoed in response and error body |
| `Idempotency-Key` | Required for side-effecting POSTs that create money/records or trigger external effects |
| `If-Match` / `X-Resource-Version` | Optimistic concurrency for editable resources (`updatedAt` or integer version) |
| `Accept-Language` | UI/localised errors (default `en-IN`) |

## 3. Response conventions

- Success responses return the resource JSON (no wrapper envelope) with `200`, created `201` (with `Location` header where relevant), no-content `204`.
- Lists: `{ "data": [ … ], "pageInfo": { "nextCursor": "…", "hasNextPage": true, "limit": 25 } }`.
- Cursor format: opaque base64url of sort key values (`created_at`, `id`), validated server-side; invalid cursor → 400 `VALIDATION_FAILED`.
- Default limit 25, max 100; `sort` restricted to allowlisted fields with stable tie-breaker `id`.
- Bulk/async operations return `202 Accepted` with `{ "jobId": "…" }`; status via `GET /api/v1/jobs/:id` (permission-scoped).

### Error envelope

```json
{ "error": { "code": "FORBIDDEN", "message": "You do not have permission to perform this action", "details": null, "requestId": "…" } }
```

Codes list: `docs/ERROR_HANDLING.md` §1.

## 4. Validation

- zod schemas live in `packages/validation` (or module-local `schemas.ts` re-exported) and are shared by web forms and API.
- Objects are strict: unknown fields → 400.
- Strings: max length always specified; enums constrained; emails normalised lowercase; UUID format validated.
- Query params coerced explicitly (numbers, booleans, ISO dates), never implicit truthiness.

## 5. Authentication, tenancy & authorization on endpoints

- Default: every route requires a valid session AND an organization context AND a declared permission (`@RequirePermission`).
- `@Public()` only for: health endpoints, auth endpoints (register/login/verify/reset/forgot), public landing forms and careers pages, webhook receivers (which must verify signatures with a dedicated guard), ICS feed by signed token.
- Platform endpoints live under `/api/v1/platform/*` and require platform-scope permissions.
- Portal endpoints live under `/api/v1/portal/*` and require `member_type = client` plus resource scoping.
- Tenant id is never accepted from the request body.

## 6. Pagination, filtering, sorting

- Filters as typed query params (`?status=active&ownerId=…&createdFrom=…`); indexed columns only.
- Search param `q` where supported (full-text or trigram).
- Sorting allowlist per endpoint, default `-createdAt` (descending) or explicit stable order.

## 7. Idempotency

- `Idempotency-Key` header (UUID or 8–64 char token). Scope: `(organization_id, key, route)`.
- Table `idempotency_keys` stores `request_hash`, `response_status`, `response_body`, `expires_at` (24 h).
- Concurrent duplicate in flight → 409 `CONFLICT` or wait; completed → replay exact status/body with `Idempotent-Replayed: true` header.

## 8. Versioning & deprecation

- `/api/v1` for all current endpoints. Additive fields and new endpoints are non-breaking.
- Breaking change → new `/api/v2` route family; old version kept for at least 6 months with `Deprecation` and `Sunset` headers.
- Event contracts versioned separately (`eventVersion`, `.v2` event types).

## 9. Rate limiting

- Global per-user/org/IP bucket (default 300 req/min; configurable via env).
- Stricter: auth endpoints (10/min/IP + per-account lockout), public form endpoints (20/min/IP), AI/voice (entitlement-based), exports (10/hour/user).
- Exceeded → 429 `RATE_LIMITED` with `Retry-After`.

## 10. Security headers & CORS

- Helmet (CSP, nosniff, frameguard, referrer policy, hidePoweredBy).
- CORS disabled by default for same-origin proxy; if enabled via `CORS_ORIGINS` allowlist, credentials allowed only for listed origins.

## 11. Health & system endpoints (implemented now)

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /healthz` | Public | Liveness: `{ status: "ok", uptimeSeconds, version }` — no dependencies |
| `GET /readyz` | Public | Readiness: checks database (`SELECT 1`) and queue configuration; `200` when ready, `503` with per-check details when not |
| `GET /api/v1/system/info` | Public | Product name, API version, environment name, default locale/timezone/currency, enabled foundation features |

Example:

```bash
curl -s http://localhost:3001/healthz
# {"status":"ok","version":"0.1.0","uptimeSeconds":12.4}

curl -s http://localhost:3001/readyz
# {"status":"ok","checks":{"database":{"status":"up","latencyMs":3},"queue":{"status":"configured"}}}
```

## 12. Endpoint documentation requirement

Each implemented endpoint in future prompts ships with: purpose, method/path, permissions, request schema, responses, error codes, one curl example (in module spec/OpenAPI). OpenAPI generation is set up in P1 (`@nestjs/swagger` or zod-based generator — decide in P1 ADR if needed).

## 13. Webhooks (inbound)

- Path `/api/v1/webhooks/<provider>/<connectionId?>`; `@Public()` + signature guard (HMAC / provider SDK verification), timestamp tolerance (5 min), raw body preserved for signature check, event id dedupe in `integration_webhook_events`.
- Respond 2xx quickly, process via queue.

## 14. Testing standard for endpoints

For each endpoint: happy path, validation failure (400 envelope), unauthenticated (401), forbidden (403), other-tenant/not-found (404), conflict/idempotency (409), pagination stability where list. Use Supertest against the Nest app with real PostgreSQL for integration tests.

## Prompt 1 endpoint catalogue (base `/api/v1`)

All endpoints require an authenticated session cookie unless marked public. Responses are JSON; errors use the standard envelope (`docs/ERROR_HANDLING.md`). The web app calls the API through the Next.js rewrite at `/api/*` (same origin, cookie travels automatically).

| Area | Method & path | Notes |
| --- | --- | --- |
| Auth | `POST /auth/register` (public) | Creates user + session; 201 |
| Auth | `POST /auth/login` (public) | 200; sets session cookie |
| Auth | `POST /auth/logout`, `POST /auth/logout-all` | Revokes current / all sessions |
| Auth | `GET /auth/me`, `GET /auth/sessions`, `DELETE /auth/sessions/:id` | Profile context, session list/revoke |
| Auth | `POST /auth/change-password` | Verifies current password, revokes other sessions |
| Auth | `POST /auth/switch-organization` | Body `{ organizationId }`, membership validated |
| Auth | `POST /auth/forgot-password` (public), `POST /auth/reset-password` (public) | Single-use hashed token |
| Users | `GET/PATCH /users/me`, `POST/GET/DELETE /users/me/avatar` | Profile, preferences, avatar (data URL up to 1 MB) |
| Organizations | `GET /organizations`, `POST /organizations`, `GET /organizations/current/:id` | Create / list own organizations |
| Organizations | `GET/PATCH /organizations/current`, `GET/PATCH /organizations/current/settings` | General, localization, branding, team defaults |
| Organizations | `PATCH /organizations/current/security`, `GET /organizations/current/security-logs` | Password policy, session settings, security audit |
| Organizations | `GET /organizations/current/dashboard`, `GET /organizations/current/audit-logs` | Real counts and recent audit events |
| Members | `GET /organizations/current/members`, `GET/PATCH/DELETE /organizations/current/members/:id` | Role, department/team, status, removal, last-owner guard |
| Invitations | `GET/POST /organizations/current/invitations`, `POST …/:id/resend`, `DELETE …/:id` | Create/revoke; email delivery only when configured |
| Invitations | `GET /invitations/:token` (public), `POST /invitations/:token/accept` | Validate and accept for the invited email |
| RBAC | `GET/POST /roles`, `GET /roles/permissions`, `PATCH/DELETE /roles/:id` | System roles protected |
| Departments | `GET/POST /departments`, `GET/PATCH/DELETE /departments/:id`, `PUT /departments/:id/members` | Archive via `DELETE` (soft) |
| Teams | `GET/POST /teams`, `GET/PATCH/DELETE /teams/:id`, `PUT /teams/:id/members` | Team lead, members, visibility |
| Integrations | `GET/POST /organizations/current/integrations`, `PATCH/DELETE /organizations/current/integrations/:id` | Config foundations; status is `pending`/`disconnected` unless verified |
| Subscriptions | `GET /organizations/current/subscription`, `GET /organizations/current/entitlements` | Plan, status, trial, effective features |
| Platform | `GET /platform/overview`, `GET /platform/organizations`, `GET /platform/organizations/:id`, `POST /platform/organizations/:id/status` | Platform Super Admin only |
| Platform | `GET /platform/users`, `GET /platform/audit-logs`, `GET /platform/plans`, `GET /platform/subscriptions`, `POST /platform/organizations/:id/subscription` | Platform-scope permissions |

List endpoints accept `page`, `pageSize`, `search` where applicable and return `{ items, page, pageSize, total }`.

Organization-scoped calls: the active organization comes from the session; an `x-organization-id` header may select another organization the user is an active member of.
