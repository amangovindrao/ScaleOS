# Coding Standards

Applies to all TypeScript/JavaScript in the workspace (apps, packages, database, scripts).

## 1. Language & tooling

- **TypeScript strict** everywhere (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`). No `any` (use `unknown` + narrowing); no non-null assertions unless proven and commented; no `@ts-ignore` (prefer `@ts-expect-error` with reason).
- ESLint flat config (root `eslint.config.mjs` using `packages/config/eslint/base.mjs` + React/Next additions for web). Warnings are errors in CI (`--max-warnings=0`).
- Prettier: single quotes, semicolons, trailing commas, print width 100, LF endings. Format before commit (`pnpm format`).
- ESM in packages and web/worker; NestJS API uses CommonJS (`module: commonjs`) for decorators/reflect-metadata compatibility. Package exports are CJS-compatible for API consumption (compiled to `dist`). Do not mix module systems inside one package.

## 2. Naming

| Item | Convention | Example |
| --- | --- | --- |
| Files (TS) | kebab-case | `tenant-context.guard.ts`, `role-templates.ts` |
| Classes/types | PascalCase | `OrganizationService`, `TenantContext` |
| Functions/variables | camelCase | `withTenant`, `permissionKeys` |
| Constants | UPPER_SNAKE_CASE | `QUEUE_NAMES`, `DEFAULT_PAGE_LIMIT` |
| React components | PascalCase file + export | `SystemStatusCard.tsx` |
| Permission keys | lowercase dotted | `finance.invoices.approve` |
| Events | lowercase dotted, past tense | `crm.deal.won` |
| DB tables/columns | snake_case plural | `organization_memberships`, `created_at` |
| Env vars | UPPER_SNAKE_CASE | `DATABASE_URL` |

## 3. Imports & boundaries

- Import workspace packages only via `@scaleos/<name>`; never deep relative paths across packages.
- Apps/packages must not import from each other's `src` except `@scaleos/database` package name.
- Domain module folders may import from `foundation/*`, `shared`, and their own files — never another domain module's internals (`docs/MODULE_DEPENDENCIES.md`).
- No circular imports; types via `import type`.

## 4. Error handling

- Throw typed `AppError` subclasses from `@scaleos/shared` for expected failures; never throw strings.
- Never swallow errors silently (empty `catch {}` is a lint error); log with context or rethrow.
- Never return raw Prisma/HTTP errors to clients; global filter maps them.
- Async code: always `await`; floating promises are lint errors (`no-floating-promises`).

## 5. Validation & types

- All external input (HTTP, env, queue payloads, AI tool args) validated with zod; types inferred from schemas (`z.infer`) where possible.
- Avoid `as` casts; if unavoidable, narrow immediately.
- Discriminated unions for state machines; exhaustive `switch` with `never` check.
- Shared contract types live in `@scaleos/types` / `@scaleos/validation`.

## 6. Database access

- Tenant data access only through `withTenant(client, organizationId, tx => …)`; platform access only via `withPlatformAccess`.
- No SQL string interpolation; raw SQL uses parameterised `$executeRaw`/`$queryRaw` tagged templates. `$executeRawUnsafe`/`$queryRawUnsafe` are forbidden outside migration/DDL test helpers.
- Select only needed fields on hot paths; always paginate lists; index every filter/sort column.
- Transactions short; no network calls inside transactions.

## 7. API & security

- Every controller route has `@RequirePermission(...)`, `@RequirePlatformPermission(...)`, `@Public()`, or a documented webhook/signature guard.
- Never trust client-provided tenant ids or role claims.
- Never log secrets, tokens, passwords, cookies, full card/bank data, AI message content.
- Use `crypto.randomBytes`/`randomUUID` for tokens/ids; tokens stored hashed.

## 8. Money, dates, time

- Money: never `number` floats for arithmetic; use decimal strings/integer minor units with a decimal helper; include currency; DB `numeric(18,4)`.
- Time: store `timestamptz` UTC; convert with organization/user IANA timezone for business rules (due dates, shifts, reports); use explicit timezone-aware library functions — no manual offset math.
- IDs: UUIDv7.

## 9. React / Next.js

- Server Components by default; add `"use client"` only when hooks/browser APIs are needed, as deep in the tree as possible.
- No hardcoded colours/font sizes — use design tokens/Tailwind semantic classes (`bg-surface`, `text-muted`, etc. — see `docs/DESIGN_SYSTEM.md`).
- Every data view handles loading, empty, error, and permission-denied states.
- Accessible semantic HTML; buttons are `<button>`; labels linked to inputs; focus styles never removed.
- No secrets in client bundles; only `NEXT_PUBLIC_*`.

## 10. Tests

- Co-locate unit tests `src/**/__tests__/*.test.ts`; integration tests in `test/`.
- Descriptive test names: "returns 404 when organization belongs to another tenant".
- Arrange–Act–Assert; no dependence on test execution order; unique data per run.
- Use `@scaleos/*` imports like production code.

## 11. Comments & docs

- Comments explain *why*, not *what*; no commented-out code; no TODOs without an issue/owner reference (avoid TODOs entirely where possible).
- Export public APIs with brief JSDoc when intent is non-obvious.
- Update docs in the same change as behaviour (module spec, env vars, ADR).

## 12. Git hygiene

- Conventional commit prefixes (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`).
- Small commits; never commit `.env`, dumps, generated Prisma client, build output, local data.
- Never force-push shared branches; never rewrite history without approval.
