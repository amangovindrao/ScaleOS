# ScaleOn OS

Multi-tenant **Agency Operating System** — one platform for CRM and sales, client onboarding and delivery, marketing, HR and workforce, finance, communication, analytics, automation, and AI assistant/voice across 38 modules.

This repository holds the technical foundation: product and architecture documentation, a strict TypeScript monorepo, a tenant-isolated PostgreSQL schema, the permission catalog and built-in roles, an API, a background worker and a web shell.

## Architecture at a glance

| Piece    | Path          | What it is                                                                                                                                                                                     |
| -------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web      | `apps/web`    | Next.js 16 App Router shell, Tailwind CSS 4, consumes `@scaleon/ui` tokens                                                                                                                     |
| API      | `apps/api`    | NestJS REST API on `:3001`, prefix `/api/v1`, health at `/healthz` and `/readyz`                                                                                                               |
| Worker   | `apps/worker` | BullMQ worker (system queue bootstrap; requires `REDIS_URL`)                                                                                                                                   |
| Database | `database`    | Prisma 7 schema (multi-file), SQL migration with forced RLS, seed and tenancy helpers                                                                                                          |
| Packages | `packages/*`  | `types` (contracts, events, queues), `shared` (errors, cursors, retry), `validation` (Zod), `permissions` (catalog + roles), `ui` (tokens + primitives), `config` (ESLint/Prettier/TS presets) |

Request flow: `web → /api/* rewrite → api → withTenant(orgId) → PostgreSQL (RLS)`; async work uses a transactional outbox → BullMQ queues on Redis/Valkey → worker.

Key decisions are recorded as ADRs in [`docs/DECISIONS`](docs/DECISIONS/README.md); the system overview is in [`docs/SYSTEM_ARCHITECTURE.md`](docs/SYSTEM_ARCHITECTURE.md).

## Prerequisites

- Node.js 24+ (`.nvmrc`), pnpm 10 (`corepack enable`)
- PostgreSQL 18 (or Docker: `docker compose -f infrastructure/docker-compose.yml up -d`)
- Redis/Valkey 8 for the worker and queue-backed features (optional for the API read endpoints)

## Quickstart

```bash
pnpm install
cp .env.example .env                 # fill in credentials; never commit .env
pnpm db:migrate:deploy               # apply database/migrations
pnpm db:seed                         # permissions, platform roles, features, default plan, settings
pnpm dev                             # api (:3001), worker and web (:3000) in parallel
```

Open `http://localhost:3000` for the web shell and `http://localhost:3001/healthz` for the API.
On Windows, if Prisma cannot write its engine cache, set `PRISMA_SCHEMA_ENGINE_BINARY` to a local copy of the `schema-engine` binary.

## Scripts (run from the repository root)

| Script                                            | Purpose                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev` / `dev:api` / `dev:web` / `dev:worker` | Development servers                                                      |
| `pnpm build`                                      | Build all packages and apps (topological order)                          |
| `pnpm typecheck`                                  | Strict TypeScript check across the workspace                             |
| `pnpm lint` / `pnpm format` / `pnpm format:check` | ESLint (zero warnings) and Prettier                                      |
| `pnpm test`                                       | Package test suites (Vitest)                                             |
| `pnpm verify:foundation`                          | Non-database foundation checks against the built packages                |
| `pnpm db:generate`                                | Regenerate the Prisma client into `database/src/generated/prisma`        |
| `pnpm db:migrate:deploy` / `db:migrate:status`    | Apply / inspect migrations                                               |
| `pnpm db:migrate:create <name>`                   | Create a new migration from schema changes (needs `SHADOW_DATABASE_URL`) |
| `pnpm db:seed`                                    | Idempotent seed of catalog data                                          |
| `pnpm db:reset`                                   | Development-only reset (refuses when `NODE_ENV=production`)              |
| `scripts/backup-db.sh [file]`                     | `pg_dump` custom-format backup (needs `DATABASE_URL`)                    |
| `pnpm check`                                      | Format check, lint, typecheck, tests and build in one go                 |

## Repository layout

```text
apps/            api, web, worker
packages/        config, types, shared, validation, permissions, ui
database/        schema/ (Prisma), migrations/, seeds/, src/ (client, tenancy, seed), documentation/
docs/            product, architecture, module specs, ADRs, operations
infrastructure/  docker-compose.yml, Dockerfiles
scripts/         migration helpers, backup, foundation verification
.github/         CI workflow
```

## Documentation index

- Product: [`docs/PROJECT_AUDIT.md`](docs/PROJECT_AUDIT.md), [`docs/PRODUCT_VISION.md`](docs/PRODUCT_VISION.md), [`docs/MASTER_PRD.md`](docs/MASTER_PRD.md), [`docs/MODULE_INVENTORY.md`](docs/MODULE_INVENTORY.md), [`docs/MODULE_DEPENDENCIES.md`](docs/MODULE_DEPENDENCIES.md), [`docs/IMPLEMENTATION_ROADMAP.md`](docs/IMPLEMENTATION_ROADMAP.md)
- Modules: [`docs/modules/`](docs/modules) (38 modules across 9 domain documents)
- Architecture: [`docs/SYSTEM_ARCHITECTURE.md`](docs/SYSTEM_ARCHITECTURE.md), [`docs/DECISIONS/`](docs/DECISIONS/README.md) (ADR-001 to ADR-013)
- Platform: [`docs/MULTI_TENANCY.md`](docs/MULTI_TENANCY.md), [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md), [`docs/AUTHORIZATION_AND_RBAC.md`](docs/AUTHORIZATION_AND_RBAC.md), [`docs/API_STANDARDS.md`](docs/API_STANDARDS.md), [`docs/SECURITY_POLICY.md`](docs/SECURITY_POLICY.md), [`docs/AUDIT_LOGGING.md`](docs/AUDIT_LOGGING.md), [`docs/ERROR_HANDLING.md`](docs/ERROR_HANDLING.md), [`docs/BACKGROUND_JOBS.md`](docs/BACKGROUND_JOBS.md), [`docs/INTEGRATION_ARCHITECTURE.md`](docs/INTEGRATION_ARCHITECTURE.md), [`docs/AI_ARCHITECTURE.md`](docs/AI_ARCHITECTURE.md), [`docs/VOICE_AI_ARCHITECTURE.md`](docs/VOICE_AI_ARCHITECTURE.md)
- Data: [`docs/DATABASE_ARCHITECTURE.md`](docs/DATABASE_ARCHITECTURE.md), [`docs/DATABASE_RELATIONSHIPS.md`](docs/DATABASE_RELATIONSHIPS.md), [`database/documentation/README.md`](database/documentation/README.md)
- Delivery: [`docs/TESTING_STRATEGY.md`](docs/TESTING_STRATEGY.md), [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md), [`docs/ENVIRONMENT_VARIABLES.md`](docs/ENVIRONMENT_VARIABLES.md), [`docs/OPEN_SOURCE_POLICY.md`](docs/OPEN_SOURCE_POLICY.md), [`docs/DEVELOPMENT_GUIDELINES.md`](docs/DEVELOPMENT_GUIDELINES.md), [`docs/CODING_STANDARDS.md`](docs/CODING_STANDARDS.md)
- Design: [`docs/UI_UX_GUIDELINES.md`](docs/UI_UX_GUIDELINES.md), [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md)

## Scope of this foundation build

Included: multi-tenant schema with forced row-level security, append-only audit log trigger, permission catalog (organization + platform scopes), built-in role templates, tenancy helpers (`withTenant`, `withPlatformAccess`), idempotent seed, API with `/healthz`, `/readyz`, `/api/v1/system/info`, error envelope and request-id middleware, rate limiting, security headers, BullMQ worker bootstrap, Next.js web shell with light/dark theme and live platform status.

Not yet included (see the roadmap): authentication and sessions, organization management, and the 38 business modules.

## License

Proprietary — `UNLICENSED`. All rights reserved.

## Platform Core (Prompt 1) — quick start

```bash
cp .env.example .env          # set DATABASE_URL and secrets
pnpm install
pnpm build                    # builds packages, database client, api, worker, web
pnpm db:migrate:deploy        # applies migrations incl. 20261220000001_platform_core
pnpm db:seed                  # system catalog only (permissions, roles, plans, features) — no demo data
pnpm platform:bootstrap -- --email owner@yourcompany.com --password "<strong password>" --firstName Ada --lastName Owner
pnpm dev                      # API :3001, web :3000, worker
```

Open http://localhost:3000, register a normal user, create an organization, then invite members. Platform Super Admin (created only by the bootstrap CLI) signs in and uses `/platform`. Details: `docs/DEPLOYMENT_GUIDE.md`, `docs/AUTHENTICATION.md`, `docs/API_STANDARDS.md`.

Tests: `pnpm --filter @scaleon/api test` (unit test runs without a database; `platform-core.e2e.test.ts` runs only when `TEST_DATABASE_URL` or `DATABASE_URL` points to a migrated and seeded database).
