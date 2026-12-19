# Testing Strategy

Decision record: `docs/DECISIONS/ADR-012-testing-quality.md`. Implementation: Vitest configs per package, tests in packages, `apps/api/test`, `database/tests`. CI workflow `.github/workflows/ci.yml`.

## 1. Test pyramid & responsibilities

| Layer | Tool | Scope | Runs |
| --- | --- | --- | --- |
| Unit | Vitest | Pure logic: permission catalog/evaluator, role templates, shared errors, validation schemas, API pipes/filters, worker helpers | Always (no external services) |
| Database integration | Vitest + real PostgreSQL | Migrations, seed idempotency, RLS tenant isolation, audit immutability triggers | `TEST_DATABASE_URL` set (CI Postgres service) |
| API integration | Vitest + `@nestjs/testing` + Supertest | HTTP envelope, auth, guards, CRUD + validation + permission + tenant isolation per endpoint | API package tests; DB-backed ones with `DATABASE_URL`/`TEST_DATABASE_URL` |
| Component (web) | Vitest + Testing Library | Design-system primitives, forms, state rendering | Optional per component; introduced P1 |
| E2E | Playwright (Chromium) | Critical user journeys at 390 px and 1280 px | When browsers installed + app running |
| Security regression | Vitest suites | IDOR probes, privilege escalation, XSS payloads, prompt-injection fixtures (P5) | Always where pure; DB where needed |

## 2. Rules

1. **Every module ships tests** covering the "Testing requirements" listed in its spec (`docs/modules/`).
2. **Tenant isolation is a test category, not an afterthought**: for every new tenant table/endpoint add a cross-tenant negative test.
3. **Do not mock the database for RLS/tenant tests** — use real PostgreSQL.
4. **No fabricated data in shipped code**; test factories live under `__tests__/factories` or `database/tests/helpers` and generate unique values per run (`crypto.randomUUID()` in names/emails/slugs) so tests can run in parallel and against a non-empty database.
5. **Tests clean up their own data** (delete by org ids created in the test using platform access) or use transaction-per-test where possible; never `TRUNCATE` shared tables.
6. **Deterministic**: fixed system time via injected clock (`vi.setSystemTime`), no sleeps for timing, no network access from unit tests.
7. **Meaningful assertions**: assert status codes AND envelope/body; for math tests compute expectations independently (integer minor units / decimal).
8. **Regression tests**: every bug fix adds a failing-then-passing test.
9. **No skipped tests without a visible reason**: DB/queue integration tests use `describe.skipIf(!process.env.TEST_DATABASE_URL)` (Vitest reports skipped count clearly).

## 3. Database test workflow

```bash
# Local (example using docker compose from infrastructure/)
docker compose -f infrastructure/docker-compose.yml up -d postgres valkey
set DATABASE_URL=postgresql://scaleon:scaleon@localhost:5432/scaleon_os
set TEST_DATABASE_URL=postgresql://scaleon:scaleon@localhost:5432/scaleon_os_test
pnpm db:migrate:deploy   # applies migrations to DATABASE_URL
pnpm db:seed             # idempotent system data (permissions, roles, features, default settings)
pnpm test                # unit + DB integration + API tests
```

- In Git Bash on Windows use `export VAR=...`; scripts are Node-based and cross-platform (`pnpm db:migrate`).
- CI: `postgres:18` service container, migrate from scratch, seed, run all tests.

## 4. What exists in this foundation

| Area | Tests |
| --- | --- |
| `packages/permissions` | Catalog format/uniqueness, role template expansion and invariants, evaluator (`can`, deny by default, expiry, suspension) |
| `packages/shared` | `AppError` codes/statuses/envelope, cursor encode/decode/validation, retry classification helper |
| `packages/validation` | Env schemas, pagination schema (limit cap), slug/email rules |
| `database` | RLS isolation (org A/B, no context, platform bypass), forced RLS check, audit immutability trigger, seed idempotency (requires `TEST_DATABASE_URL`) |
| `apps/api` | `/healthz`, `/readyz` (DB up/down handling), `/api/v1/system/info`, 404 error envelope, request-id echo, validation error envelope (zod pipe) |
| `apps/worker` | Retry classification, envelope validation, queue name registry |

## 5. E2E plan (P1+)

- Scenarios: register → verify → login → create organization; invite member → accept → role scoping; tenant switch; core P2 flow lead → deal → project → task → time → invoice; client portal scoping; voice flow smoke (P5).
- Viewports: 390×844 and 1280×800.
- Playwright browsers are not bundled; install with `pnpm exec playwright install chromium` when E2E suites are enabled.

## 6. Quality gates (`pnpm check`)

`pnpm format:check` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build`. CI runs the same in a single job after installing with a frozen lockfile and generating the Prisma client.

Coverage reporting (`vitest --coverage`) is available ad hoc; no global threshold gate until domain modules exist. Critical modules (permissions, tenancy helpers) are expected to keep every branch exercised by listed cases.
