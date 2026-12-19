# Database Documentation

Quick reference for the database folder. The full architecture and ER documentation lives in `docs/DATABASE_ARCHITECTURE.md` and `docs/DATABASE_RELATIONSHIPS.md`.

## Folder layout

| Path               | Contents                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `schema/`          | Multi-file Prisma schema (`base.prisma`, `identity.prisma`, `rbac.prisma`, `platform.prisma`, `ai.prisma`)                             |
| `migrations/`      | Forward-only SQL migrations generated with `prisma migrate diff` plus hand-written RLS/trigger/constraint SQL                          |
| `seeds/`           | `seed.ts` — idempotent system catalog seed (permissions, platform roles, features, default plan, platform settings). No demo data.     |
| `src/`             | `@scaleon/database` runtime helpers: Prisma client factory, `withTenant`, `withPlatformAccess`, health check, system catalog constants |
| `generated/`       | Prisma generated client (git-ignored, recreated by `pnpm db:generate`)                                                                 |
| `tests/`           | Vitest integration tests (RLS isolation, audit immutability, seed idempotency) — run when `TEST_DATABASE_URL` is set                   |
| `prisma.config.ts` | Prisma 7 CLI configuration (schema path, migrations path, datasource URL from `DATABASE_URL`)                                          |

## Schema → table map

| Schema file       | Models                                                                                                                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base.prisma`     | generator + datasource                                                                                                                                                                                                                                                                         |
| `identity.prisma` | `User`, `UserProfile`, `Session`, `AuthToken`, `UserAuthAccount`, `Organization`, `OrganizationSetting`, `OrganizationMembership`, `OrganizationInvitation`                                                                                                                                    |
| `rbac.prisma`     | `Department`, `Team`, `TeamMember`, `Role`, `RolePermission`, `UserRoleAssignment`                                                                                                                                                                                                             |
| `platform.prisma` | `PlatformSetting`, `Permission`, `Feature`, `Plan`, `PlanFeature`, `OrganizationSubscription`, `OrganizationFeatureEntitlement`, `AuditEvent`, `Notification`, `FileObject`, `IntegrationConnection`, `IntegrationSyncRun`, `BackgroundJob`, `OutboxEvent`, `ProcessedEvent`, `IdempotencyKey` |
| `ai.prisma`       | `AiSession`, `AiMessage`, `AiToolExecution`                                                                                                                                                                                                                                                    |

## Raw SQL additions (in migrations, not in Prisma schema)

- Forced RLS + tenant policies (`app.current_org_id`, `app.bypass_rls`) on every tenant table.
- Audit immutability trigger (`audit_events` rejects UPDATE/DELETE).
- Case-insensitive unique email index.
- Partial unique indexes for soft-deleted rows (`WHERE deleted_at IS NULL`).
- Check constraints for platform vs organization scope consistency.

Whenever you add a table with `organization_id`:

1. Add the RLS block at the end of your new migration (copy the pattern from `20261220000000_init/migration.sql`).
2. Add an isolation test in `tests/tenant-isolation.test.ts`.
3. Update `docs/DATABASE_ARCHITECTURE.md` and, if relationships changed, `docs/DATABASE_RELATIONSHIPS.md`.

## Common commands

```bash
pnpm db:generate          # prisma generate into database/src/generated/prisma
pnpm db:migrate:deploy    # apply committed SQL migrations to DATABASE_URL
pnpm db:migrate:create -- add_something   # create new migration folder from schema diff
pnpm db:seed              # idempotent system seed
pnpm db:reset             # dev only: drop + migrate + seed (blocked when NODE_ENV=production)
```
