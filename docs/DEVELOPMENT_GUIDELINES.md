# Development Guidelines

## 1. Prerequisites

- Node.js ≥ 24 (local verified: 26.14.0), pnpm 10+ (local verified: 10.33.2).
- PostgreSQL ≥ 16 (local verified: 18.4) — via Docker Compose (`infrastructure/docker-compose.yml`) or an existing server.
- Valkey/Redis-protocol server (Compose provides `valkey:8-alpine`).
- No paid services or credentials required.

## 2. First-time setup

```bash
pnpm install                 # installs all workspaces and generates Prisma client (postinstall)
cp .env.example .env         # safe local defaults
docker compose -f infrastructure/docker-compose.yml up -d postgres valkey
pnpm db:migrate:deploy       # apply SQL migrations
pnpm db:seed                 # idempotent system catalogs (permissions, roles, features, settings)
pnpm dev                     # api + worker + web
```

URLs: web http://localhost:3000 · API http://localhost:3001 (health: `/healthz`, `/readyz`).

## 3. Repository map

| Path | Contents |
| --- | --- |
| `apps/web` | Next.js frontend (App Router, Tailwind 4, design system usage) |
| `apps/api` | NestJS REST API `/api/v1`, foundation endpoints, error envelope, validation, security |
| `apps/worker` | BullMQ worker bootstrap (queues, retries, graceful shutdown) |
| `packages/permissions` | Permission catalog, role templates, evaluator |
| `packages/validation` | Shared zod schemas (env, pagination, common fields) |
| `packages/types` | Shared TS types (API error, event names/envelope, domain constants) |
| `packages/shared` | `AppError` hierarchy, cursor helper, retry helper, constants |
| `packages/ui` | Design tokens (`tokens.css`) and React primitives |
| `packages/config` | Tsconfig bases, ESLint flat config, Prettier config |
| `database` | Prisma multi-file schema, SQL migrations (incl. RLS), seed, generated client, tenant helpers |
| `docs` | Product, architecture, module specs, ADRs, policies |
| `scripts` | Node utility scripts (db helpers, backup) |
| `infrastructure` | Docker Compose, Dockerfiles |
| `tests` | Cross-cutting E2E suites (Playwright, added with E2E work) |

## 4. Everyday commands (run from repo root)

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run api, worker, web together |
| `pnpm dev:api` / `dev:web` / `dev:worker` | Individual apps |
| `pnpm build` | Build all workspaces in dependency order |
| `pnpm lint` | ESLint across workspace |
| `pnpm typecheck` | `tsc --noEmit` per workspace |
| `pnpm test` | Vitest unit + integration tests (DB suites need `TEST_DATABASE_URL`) |
| `pnpm format` / `pnpm format:check` | Prettier |
| `pnpm check` | format:check + lint + typecheck + test + build (pre-push gate) |
| `pnpm db:generate` | Prisma client generation |
| `pnpm db:migrate:deploy` | Apply committed migrations |
| `pnpm db:migrate:create -- <name>` | Generate new migration SQL from schema diff (review before commit) |
| `pnpm db:seed` | Seed idempotent system data |
| `pnpm db:reset` | **Dev only** — drop, recreate, migrate, seed (refuses when `NODE_ENV=production`) |

Windows note: run commands in Git Bash or any POSIX-compatible shell; npm scripts avoid shell-specific syntax.

## 5. Change workflow

1. Read the module spec (`docs/modules/`) and relevant ADRs before changing behaviour.
2. Contract first: update/extend zod schema and (if needed) types/events.
3. Migration: edit Prisma schema → generate migration SQL → review SQL (RLS policies, indexes, constraints) → apply locally → test.
4. Implement service logic; keep tenant context (`withTenant`) and permission checks explicit.
5. Write tests (happy, validation, permission, tenant isolation, failure cases from module spec).
6. Update docs: module spec, API/events catalog, env vars, ADR for design decisions.
7. Run `pnpm check`; manually verify UI at 390 px and 1280 px for UI changes.

## 6. Database change rules

- Never edit an applied migration; create a new one.
- Every new tenant-owned table: `organization_id`, indexes leading with `organization_id`, RLS enable+force+policy (use the helper SQL pattern in `database/migrations/*_init/migration.sql`), soft delete where records are user data.
- Unique constraints on tenant data include `organization_id`; partial unique indexes (`WHERE deleted_at IS NULL`) for soft-deleted uniqueness.
- Generated migration SQL must be committed with the schema change.
- Seeds only insert system configuration and built-in roles/permissions/features — no demo business data.

## 7. Code conventions (summary)

See `docs/CODING_STANDARDS.md`: TypeScript strict, no `any`, no floating money, explicit error types, no business logic in controllers, module boundaries per `docs/MODULE_DEPENDENCIES.md`.

## 8. Testing locally without Docker

- `database/tests` and DB integration tests accept any `TEST_DATABASE_URL` (e.g., local PostgreSQL). Create a separate database `scaleon_os_test`; apply migrations with `DATABASE_URL=$TEST_DATABASE_URL pnpm db:migrate:deploy`, then seed.
- Unit tests need no database or Redis.

## 9. Common issues

| Symptom | Cause / fix |
| --- | --- |
| `Prisma client not generated` | Run `pnpm db:generate` |
| API `/readyz` reports database down | Check `DATABASE_URL` and that PostgreSQL is running |
| Worker exits immediately | `REDIS_URL` missing/unreachable — start Valkey/Redis or set the variable |
| `pnpm install` blocked by build scripts | pnpm 10 blocks dependency scripts unless allowlisted in `pnpm-workspace.yaml`; only `prisma` and `@prisma/engines` are allowlisted |
| Port already in use | Set `API_PORT`/`PORT` or stop the process using the port |
| Windows line endings in scripts | Keep LF endings for `.sh` files (`.gitattributes`) |

## 10. Module ownership rule (how to add a domain module)

- Add `apps/api/src/modules/<domain>/` with controller (routes + `@RequirePermission`), service (business rules, `withTenant`), schemas, events publisher, tests.
- Register events in `packages/types/src/events.ts` and `docs/MODULE_DEPENDENCIES.md`.
- Add permissions to `packages/permissions/src/catalog.ts` + role templates + `docs/AUTHORIZATION_AND_RBAC.md`.
- Add tables via migration + RLS + docs (`docs/DATABASE_ARCHITECTURE.md` entity list).
- UI pages under `apps/web/src/app/(workspace)/<domain>/` using `packages/ui` primitives.
