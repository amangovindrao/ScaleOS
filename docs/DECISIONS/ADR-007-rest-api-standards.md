# ADR-007: REST API under /api/v1 with zod contracts and a single error envelope

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Clients of the API: the Next.js web app, voice/AI orchestration (in-process initially, possibly a separate voice gateway later), mobile apps later, third-party webhooks, and future public API. The API must be easy to document, test, version and secure.

## Options

| Option | Fit | Pros | Cons |
| --- | --- | --- | --- |
| **A. REST JSON, versioned `/api/v1`, zod validation, error envelope** | High | Simple tooling, cache-friendly, webhook-friendly, universal HTTP clients, easy to test with curl/supertest, OpenAPI can be generated | Multiple round-trips for complex screens |
| B. GraphQL | Medium | Flexible client queries | Complexity: authz per field, query depth/cost limits, caching harder, webhook mismatch |
| C. tRPC | Low for future public/mobile clients | End-to-end TS types | Coupled to TS monorepo, poor third-party/public API story, weaker for webhooks |
| D. gRPC | Low for browser | Performance, schemas | Browser needs proxy; poor debuggability for a SaaS |

## Decision

Choose **A**:

- Base path `/api/v1`; JSON request/response; `Content-Type: application/json`.
- Resource-oriented routes, plural nouns, kebab-case (`/api/v1/time-entries`), actions as sub-resources (`POST /invoices/:id/issue`).
- **Validation at the boundary** with zod schemas in `packages/validation` (shared with web forms); unknown fields rejected (`.strict()`); NestJS `ZodValidationPipe`.
- **Error envelope** (always):
  ```json
  { "error": { "code": "VALIDATION_FAILED", "message": "Human readable", "details": [], "requestId": "..." } }
  ```
  Codes are stable machine-readable strings (`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `CONFLICT`, `PRECONDITION_FAILED`, `RATE_LIMITED`, `IDEMPOTENCY_KEY_REUSED`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`).
- **Lists:** cursor pagination (`?limit=25&cursor=...`), stable sort keys (`created_at desc, id desc`), server-capped limit (max 100), total counts optional.
- **Idempotency:** `Idempotency-Key` header required for side-effecting POSTs that create money/state (invoices, payments, AI tool writes); stored in `idempotency_keys` with request hash + response replay.
- **Concurrency:** `If-Match`-style version/`updatedAt` check or `If-Unmodified-Since` → 409/412 on conflict for editable resources.
- **Versioning:** URL major version; additive changes stay in v1; breaking changes create `/api/v2` with deprecation headers.
- **Tenant header:** `X-Organization-Id` selects the active organization (validated against membership; session's `active_organization_id` is updated).
- **Request id:** `X-Request-Id` accepted or generated (UUID); echoed in responses and logs.
- **Security headers:** Helmet defaults + strict CORS allowlist; rate limiting via `@nestjs/throttler` with stricter buckets on auth/public endpoints.
- **Docs:** OpenAPI generated from controllers/zod schemas in P1+; every endpoint documented with one curl example in module PR.

## Consequences

- Uniform error handling in web (`ApiError` parser in `packages/shared`).
- Webhooks are plain POST endpoints with signature verification, excluded from session auth (`@Public()` + signature guard).
- Some screens need a few requests; solved by BFF aggregation or dedicated summary endpoints, not by changing API style.
