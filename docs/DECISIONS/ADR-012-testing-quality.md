# ADR-012: Testing & quality gates — Vitest, Supertest, real PostgreSQL, Playwright, CI-first

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

A multi-tenant platform with money and permissions cannot rely on manual checks. Tests must run fast locally, in CI against a real PostgreSQL (RLS is not emulated by mocks), and catch cross-tenant leaks. The stack is TypeScript across web, api, worker and packages.

## Options

| Option | Speed | Ecosystem | Notes |
| --- | --- | --- | --- |
| **A. Vitest everywhere** (unit/integration) + Nest testing + Supertest for HTTP + Playwright for E2E | Fast (Vite transform, parallel) | Excellent TS/ESM support, jest-compatible API, coverage v8 | One runner for packages/api/worker/web unit tests |
| B. Jest for API/worker + Vitest for web | Slower, two configs | Mature | Extra config sprawl |
| C. Node built-in test runner | Fast, zero deps | Fewer helpers for mocking/DOM | Less ergonomic for React/Nest |
| D. Testcontainers for DB | Realistic | Needs Docker daemon (not available in this environment) | Use compose/CI service database instead; optional locally |

## Decision

Choose **A**:

- **Unit tests** (Vitest) for pure logic in `packages/*`, guards/filters/pipes in API, worker processors and helpers.
- **API integration tests** (Vitest + `@nestjs/testing` + Supertest) running against a real PostgreSQL `TEST_DATABASE_URL`; migrations applied; tests use `withTenant`/`withPlatformAccess` and clean up their own data (unique org per test run).
- **Tenant isolation tests** are mandatory: DB-level RLS tests in `database/tests` and API-level tests in P1+.
- **E2E (Playwright)** planned for critical flows (sign-in, tenant switch, core create flows) at 390 px and 1280 px; Playwright browsers must be installed explicitly (`pnpm exec playwright install chromium`). If browser binaries are unavailable in an environment, report as not run rather than skipping silently.
- **Quality gates** (`pnpm check`): `format:check`, `lint`, `typecheck`, `test`, `build`. CI (`.github/workflows/ci.yml`) runs them with a PostgreSQL 18 service container.
- **Test data rules:** factories build unique data per run; no shared fixtures that assume empty tables; no production data in tests; no mocking of the database for tenant-isolation tests.
- **Coverage:** no arbitrary global percentage gate initially; new domain rules require tests (see module specs "Testing requirements"). Critical packages (`permissions`, `database` tenant helpers) target high branch coverage via focused cases.

## Consequences

- Fast feedback locally with `pnpm test`; DB integration tests skip with a clear message when `TEST_DATABASE_URL` is not set (and CI always sets it).
- Vitest config per workspace package; shared presets in `packages/config`.
- Playwright adds browser download size; kept in devDependencies only when E2E suites are introduced.
