# Error Handling & Failure Management

## 1. Error taxonomy

All expected failures are typed `AppError`s (`packages/shared/src/errors.ts`) with a stable machine `code`, an HTTP status and optional safe `details`.

| Code | HTTP | Meaning | Typical cause |
| --- | --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Input failed schema validation | Bad body/query/params; unknown fields |
| `UNAUTHENTICATED` | 401 | Missing/invalid/expired session | No cookie, revoked session |
| `FORBIDDEN` | 403 | Authenticated but not allowed | Missing permission, suspended membership |
| `NOT_FOUND` | 404 | Resource missing or invisible to caller | Unknown id, other tenant, deleted record |
| `CONFLICT` | 409 | State conflict | Duplicate slug/email, optimistic lock conflict, invalid transition |
| `PRECONDITION_FAILED` | 412 / 422 | Business rule not met | Approving unapproved invoice threshold, insufficient leave balance |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Idempotency key reused with a different payload | Client bug/retry with modified body |
| `RATE_LIMITED` | 429 | Too many requests | Throttler / auth lockout |
| `PAYLOAD_TOO_LARGE` | 413 | Body/file exceeds limit | Upload too big |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Wrong content type | Upload type not allowed |
| `ORGANIZATION_SUSPENDED` | 403 | Tenant is suspended | Billing/administrative suspension |
| `SERVICE_UNAVAILABLE` | 503 | Dependency down | Database/queue/AI runtime unavailable |
| `AI_PROVIDER_ERROR` | 502 | AI runtime failed | Model server timeout/error |
| `FEATURE_NOT_ENTITLED` | 402/403 | Plan/entitlement does not include feature | Free plan, expired trial, limit reached |
| `INTERNAL_ERROR` | 500 | Unexpected error | Bug — logged with stack, generic response |

## 2. Wire format

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": [{ "path": "email", "message": "Invalid email address" }],
    "requestId": "0193b8f2-7c1e-7a51-9f3e-5f0f6c1f2a10"
  }
}
```

- `message` is safe for end users; `details` optional (field errors, allowed transitions, limit info).
- Production never includes stack traces, SQL, table names or internal paths. Development may log them server-side with the same `requestId`.

## 3. Where errors are handled

| Layer | Rule |
| --- | --- |
| **Validation pipe** | zod error → 400 `VALIDATION_FAILED` with field-level `details`; strips nothing silently (strict objects reject unknown keys as 400) |
| **Domain services** | Throw `AppError` subclasses for expected failures; never throw raw `Error` for business rules |
| **Global exception filter** (API) | Maps `AppError` → status/envelope; maps known Prisma errors (`P2002` unique → 409 `CONFLICT`, `P2025` not found → 404); unknown errors → 500 `INTERNAL_ERROR`, logged with stack + requestId, alert-worthy |
| **Worker** | Job handler throws `AppError`s → job marked failed/dead-letter with code + message (no stack in DB); logs carry jobId + organizationId + outbox event id; retries with backoff; permanent errors (`VALIDATION_FAILED`, `FORBIDDEN`) go straight to dead-letter without retry |
| **Web** | `ApiError` class in `packages/shared` parses the envelope; UI shows message + requestId for support; form errors map to fields; unexpected states show retry action with the requestId |
| **AI orchestrator** | Tool failures are converted to structured `{ ok: false, code, message }` tool results (no stack); model must report failure honestly; write tools are never auto-retried without idempotency key |
| **React error boundaries** | Route-level boundaries show a friendly error with reload; log to console only in development (no external error service required) |

## 4. Retries, timeouts & idempotency

| Call type | Timeout | Retry |
| --- | --- | --- |
| Database query | statement_timeout 5 s (report queries 15 s) | Retry only connection-level errors, 2 attempts, jitter |
| Outbound HTTP (integrations) | 10 s connect+read | Idempotent methods only, 3 attempts, exponential backoff + jitter, honour `Retry-After` |
| AI runtime | 30 s first token, 120 s total stream | One retry for read-only chat; never for write tool confirmation |
| Email/queue publish | 5 s | Queue handles retries (5 attempts, backoff) then dead-letter |
| BullMQ jobs | job-specific lockDuration | attempts 5, backoff exponential 5 s, removeOnComplete keep 1000 |

- Timeouts on every external call; circuit breaker (open after N consecutive failures, half-open probe) for integrations and AI providers.
- Idempotency: `Idempotency-Key` header on side-effecting POSTs; stored in `idempotency_keys` (org-scoped) with request hash, status code, response body, 24 h TTL. Same key + same payload → replay stored response; same key + different payload → 409 `IDEMPOTENCY_KEY_REUSED`.

## 5. Failure-case checklist (per module)

Module specs each list module-specific failure cases. Every new endpoint/service must answer:

1. What happens when validation fails? (400 with field details)
2. What happens with another tenant's id / a guessed id? (404)
3. What happens when the caller lacks the permission? (403, no partial data)
4. What happens on duplicate submission / retried request? (409 or idempotent replay)
5. What happens when a dependency is down? (503 envelope, no partial writes; transaction rollback)
6. What happens when a side effect fails after commit? (outbox retry → dead letter; visible status)
7. Is the failure audited/logged with requestId but without secrets?

## 6. Background job failure handling

See `docs/BACKGROUND_JOBS.md` §Failure handling. Job status rows (`background_jobs`) hold `attempts`, `last_error` (code + message), `status`, timestamps; dead-lettered jobs are queryable by admins and alerted.

## 7. What is implemented in this foundation

- `packages/shared`: `AppError` hierarchy (`ValidationError`, `UnauthenticatedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `PreconditionFailedError`, `RateLimitedError`, `ServiceUnavailableError`, `InternalError`), `toErrorEnvelope()` and `isAppError()`.
- `apps/api`: global `AllExceptionsFilter` producing the envelope with `requestId`, `ZodValidationPipe` (validation pipe), 404 fallback route.
- Tests: shared error package unit tests; API tests for 404 envelope, validation envelope and requestId echo.

## 8. Handling "unexpected" failures

- Unexpected = bug: log full error with requestId, return `INTERNAL_ERROR`, keep the user's data consistent (transaction rollback).
- Never swallow errors silently (no empty `catch {}`); if a failure is intentionally ignored (e.g., analytics ping), log at `debug` with context.

## Prompt 1 error responses

All API errors return the envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": { "field": ["message"] }, "requestId": "…" } }
```

- `VALIDATION_ERROR` 400 — Zod validation failures; `details` maps field paths to messages (surfaced inline in forms).
- `UNAUTHENTICATED` 401 — missing/expired/revoked session.
- `FORBIDDEN` 403 — missing permission, cross-tenant access via header/switch, cross-origin state change, suspended account or organization.
- `NOT_FOUND` 404 — unknown or foreign resource (foreign tenant resources intentionally return 404).
- `CONFLICT` 409 — duplicate email, duplicate slug/name, revoked/used invitation, last-owner protection, role in use.
- `TOO_MANY_REQUESTS` 429 — rate limit or login lockout.
- Internal errors return a generic message with `requestId`; stack traces are logged server-side only and never returned.

The exception filter is `apps/api/src/common/http-exception.filter.ts`; the web client maps `details` to field errors (`ApiClientError.fieldErrors()` in `apps/web/src/lib/api.ts`).
