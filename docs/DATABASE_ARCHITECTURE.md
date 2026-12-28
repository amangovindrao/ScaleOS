# Database Architecture

Decision records: ADR-002 (tenancy/RLS), ADR-005 (PostgreSQL + Prisma). Schema files: `database/schema/`. Migration: `database/migrations/20261220000000_init/migration.sql`. Helpers: `database/src/`. Seed: `database/seeds/seed.ts`.

## 1. Technology & conventions

| Topic | Convention |
| --- | --- |
| Engine | PostgreSQL 18 (min 16) |
| ORM | Prisma 7 (`prisma-client` generator, CJS output in `database/src/generated/prisma`) with `@prisma/adapter-pg` |
| Schema layout | Multi-file schema in `database/schema/`: `base.prisma` (generator/datasource), `identity.prisma`, `rbac.prisma`, `platform.prisma`, `ai.prisma` |
| Tables/columns | snake_case plural via `@@map`/`@map`; Prisma models PascalCase singular |
| Primary keys | UUIDv7 (`@default(uuid(7))`), time-ordered for index locality |
| Timestamps | `created_at timestamptz(6) NOT NULL DEFAULT now()`; `updated_at` maintained by app (`@updatedAt`); soft delete `deleted_at timestamptz(6)` where user data can be removed |
| Money | `numeric(18,4)` + ISO-4217 `char(3)` currency; never float |
| JSON | `jsonb` with `Json` type; validated by zod in app layer |
| Enums | Prisma enums mapped to snake_case PostgreSQL enums (e.g., `member_status`) |
| Naming of constraints/indexes | `*_pkey`, `*_fkey`, `*_key`, `*_idx`; explicit in raw SQL additions |
| Tenant column | Every tenant-owned table has `organization_id uuid NOT NULL` (FK `organizations(id) ON DELETE RESTRICT`) |
| Deletion | `ON DELETE RESTRICT` default for tenant FKs; `CASCADE` only for pure child rows (e.g., role_permissions when a custom role is deleted, invitation cleanup) |
| Multi-tenancy | Every tenant table: `ENABLE` + `FORCE ROW LEVEL SECURITY` with policy on `app.current_org_id` and explicit `app.bypass_rls` |

## 2. Schema modules & entity overview

### 2.1 Identity (`identity.prisma`) — global, no RLS
| Table | Purpose | Key columns/constraints |
| --- | --- | --- |
| `users` | Global identity | `email` (stored lowercase; unique index on `lower(email)` via raw SQL), `password_hash`, `status` (`pending_verification`,`active`,`suspended`,`deactivated`), `email_verified_at`, `last_login_at` |
| `user_profiles` | 1:1 profile | `user_id` PK/FK, `first_name`, `last_name`, `phone`, `job_title`, `avatar_file_id` (logical), `locale`, `timezone`, `preferences` jsonb |
| `sessions` | Server-side sessions | `token_hash` unique, `user_id`, `active_organization_id` (logical nullable), `ip_address` (inet via raw SQL type? stored text — see note), `user_agent`, `expires_at`, `last_used_at`, `revoked_at`, `revoke_reason`; index `(user_id, revoked_at)` |
| `auth_tokens` | Verification/reset tokens | `user_id`, `purpose` enum, `token_hash` unique, `expires_at`, `consumed_at` |
| `user_auth_accounts` | OAuth identities | `user_id`, `provider`, `provider_account_id`, unique `(provider, provider_account_id)` |
| `organizations` | Tenant root | `id` = tenant id, `name`, `slug` unique (partial where not deleted), `status` (`pending`,`active`,`suspended`,`archived`), `owner_user_id`, `created_by` |
| `organization_settings` | 1:1 org config | `organization_id` PK, `timezone`, `locale`, `currency`, `fiscal_year_start_month`, `brand_name`, `brand_primary_color`, `brand_logo_file_id`, `date_format`, `working_hours` jsonb, `notification_defaults` jsonb, `security_settings` jsonb |
| `organization_memberships` | User ↔ Organization | `organization_id`, `user_id`, `member_type` (`internal`,`client`), `client_company_id` (logical nullable), `status` (`invited`,`active`,`suspended`,`removed`), `joined_at`; unique `(organization_id, user_id)` |
| `organization_invitations` | Pending invites | `organization_id`, `email`, `role_id`, `department_id`, `member_type`, `token_hash` unique, `status` (`pending`,`accepted`,`revoked`,`expired`), `invited_by`, `expires_at`, `accepted_at`, `accepted_by` |

Note: IP addresses are stored as `text` in Prisma (validated in app) to avoid Prisma `Unsupported` type friction across the pg adapter; documented deviation from native `inet`.

### 2.2 RBAC & organization structure (`rbac.prisma`) — tenant-scoped (RLS)
| Table | Purpose | Key columns/constraints |
| --- | --- | --- |
| `permissions` (in platform.prisma, global) | Permission catalog synced from code | `key` unique, `scope` (`organization`,`platform`), `domain`, `resource`, `action`, `description` |
| `departments` | Org departments (hierarchical) | `organization_id`, `name`, `code`, `parent_department_id` (self FK), `manager_user_id`, `status`, `sort_order`; partial unique `(organization_id, code) WHERE deleted_at IS NULL` |
| `teams` | Teams within departments | `organization_id`, `department_id` nullable, `name`, `lead_user_id`, description; partial unique `(organization_id, name) WHERE deleted_at IS NULL` |
| `team_members` | Team membership | PK `(team_id, user_id)`, `organization_id`, `added_at` |
| `roles` | Role definitions | `organization_id` nullable (NULL = platform-system role), `scope` (`organization`,`platform`), `key`, `name`, `description`, `is_system`, `is_assignable`; partial unique `(COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'), key) WHERE deleted_at IS NULL` (NULL-safe so platform roles are unique too) |
| `role_permissions` | Role → permission | PK `(role_id, permission_id)`, `organization_id` nullable, `granted_at` |
| `user_role_assignments` | User → role grants | `user_id`, `role_id`, `organization_id` nullable, `scope_type` (`organization`,`department`,`team`,`self`), `scope_id` nullable, `assigned_by`, `assigned_at`, `expires_at`; unique `(user_id, role_id, organization_id, scope_type, scope_id)` (null-safe via raw index) |

### 2.3 Platform & cross-cutting (`platform.prisma`)
| Table | Scope | Purpose |
| --- | --- | --- |
| `platform_settings` (global) | — | Key/value JSON platform configuration (`product_name`, `support_email`, defaults), `updated_by`, `updated_at` |
| `features` (global) | — | Feature catalog for entitlements: `key` unique, `name`, `category`, `default_enabled`, `description` |
| `plans` (global) | — | SaaS plan catalog: `key`, `name`, `description`, `price_monthly` numeric, `currency`, `is_active`, `trial_days`, `sort_order` |
| `plan_features` (global) | — | `plan_id`, `feature_id`, `enabled`, `limit_value` (int nullable — null = unlimited) |
| `organization_subscriptions` (tenant, RLS) | tenant | `organization_id`, `plan_id`, `status` (`trialing`,`active`,`past_due`,`cancelled`,`suspended`), `trial_ends_at`, `current_period_start/end`, `cancel_at_period_end`, `provider_ref` |
| `organization_feature_entitlements` (tenant, RLS) | tenant | Per-org overrides: `organization_id`, `feature_id`, `enabled`, `limit_value`, `source` (`plan`,`override`,`trial`), `expires_at`; unique `(organization_id, feature_id)` |
| `audit_events` (tenant/platform, RLS) | both | Append-only audit trail (see `docs/AUDIT_LOGGING.md`); immutable trigger; index `(organization_id, created_at desc)` |
| `notifications` (tenant, RLS) | tenant | `organization_id`, `recipient_user_id`, `type`, `title`, `body`, `data` jsonb, `channel`, `status` (`unread`,`read`,`archived`), `read_at`, `dedupe_key`; index `(recipient_user_id, status, created_at desc)` |
| `files` (tenant, RLS) | tenant | Metadata as in ADR-011: `organization_id`, `uploaded_by`, `storage_provider`, `bucket`, `object_key` unique, `original_name`, `mime_type`, `size_bytes`, `checksum_sha256`, `visibility`, `status`, `metadata`, `deleted_at` |
| `integration_connections` (tenant, RLS) | tenant | `organization_id`, `provider_key`, `name`, `status`, `config` jsonb, `secret_ref`, `encrypted_credentials`, `scopes`, `connected_by`, `last_synced_at`, `last_error`, `deleted_at`; unique `(organization_id, provider_key, name) WHERE deleted_at IS NULL` |
| `integration_sync_runs` (tenant, RLS) | tenant | `organization_id`, `connection_id`, `status`, `cursor`, `stats` jsonb, `started_at`, `finished_at`, `error_code`, `error_message` |
| `background_jobs` (tenant/platform, RLS) | both | Job status ledger as in `docs/BACKGROUND_JOBS.md`: `organization_id` nullable, `queue_name`, `job_name`, `bull_job_id`, `idempotency_key`, `payload`, `status`, `attempts`, `max_attempts`, `last_error`, timestamps; partial unique `(queue_name, idempotency_key) WHERE idempotency_key IS NOT NULL` |
| `outbox_events` (tenant/platform, RLS) | both | Transactional outbox: `organization_id` nullable, `event_type`, `event_version`, `aggregate_type`, `aggregate_id`, `payload`, `correlation_id`, `causation_id`, `occurred_at`, `status` (`pending`,`processing`,`published`,`failed`,`dead_letter`), `attempts`, `last_error`, `processed_at`; index `(status, occurred_at)` |
| `processed_events` (global, no RLS) | — | Consumer dedupe: PK `(consumer_name, event_id)`, `processed_at` |
| `idempotency_keys` (tenant, RLS) | tenant | `organization_id`, `key`, `route`, `request_hash`, `response_status`, `response_body`, `resource_id`, `expires_at`; unique `(organization_id, key, route)` |

### 2.4 AI (`ai.prisma`) — tenant-scoped (RLS)
| Table | Purpose |
| --- | --- |
| `ai_sessions` | `organization_id`, `user_id`, `title`, `mode` (`voice`,`text`), `language`, `status` (`active`,`ended`), `provider`, `model`, `config` jsonb, `started_at`, `ended_at` |
| `ai_messages` | `organization_id`, `session_id`, `role` (`user`,`assistant`,`system`,`tool`), `content`, `audio_file_id` (logical), `tool_call_id`, `token_count`, `created_at`; index `(session_id, created_at)` |
| `ai_tool_executions` | `organization_id`, `session_id` nullable, `message_id` nullable, `user_id`, `tool_name`, `risk_level`, `arguments` jsonb (redacted), `result_summary` jsonb, `status` (`pending`,`awaiting_confirmation`,`approved`,`rejected`,`executed`,`failed`), `permission_decision` (`allowed`,`denied`), `requires_confirmation`, `confirmed_by`, `error_code`, `duration_ms`, `started_at`, `finished_at` |

## 3. Raw-SQL additions in the migration (not expressible in Prisma schema)

1. Case-insensitive unique email: `CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));`
2. Partial unique indexes for soft-deleted rows (organizations.slug, roles, departments, teams, integration_connections, background_jobs idempotency).
3. Check constraints: `organization_id IS NOT NULL` for organization-scope roles/assignments (`(scope = 'platform') = (organization_id IS NULL)`), `user_role_assignments` scope consistency (`scope_type='organization'` → `scope_id IS NULL`), status/amount sanity (e.g., `files.size_bytes >= 0`).
4. `organizations.id` tenant policy + forced RLS on all tenant tables (single policy expression; see `docs/MULTI_TENANCY.md` §3).
5. `audit_events` immutability trigger (`BEFORE UPDATE OR DELETE` → raise exception).
6. Indexes for RLS-filtered list access, e.g., `(organization_id, created_at desc, id desc)` on notifications/files/ai_sessions/audit_events.

## 4. Client helpers (`@scaleon/database`)

| Export | Purpose |
| --- | --- |
| `createPrismaClient({ connectionString })` | PrismaClient with `PrismaPg` adapter |
| `withTenant(client, organizationId, fn)` | Interactive transaction; `SELECT set_config('app.current_org_id', $1, true)` then `fn(tx)` |
| `withPlatformAccess(client, fn)` | Interactive transaction; `set_config('app.bypass_rls','on',true)`; used only for platform-level operations |
| `checkDatabaseHealth(client)` | `SELECT 1` with latency, used by `/readyz` |
| `SystemCatalog` constants | Known keys for features/settings (`product_name`, etc.) |

Important: interactive transactions default timeout 5 s / maxWait 2 s; keep work inside short. Nested `withTenant` calls must pass `tx`-based repository functions rather than opening new transactions.

## 5. Migration workflow

1. Edit `database/schema/*.prisma`.
2. Generate SQL: `pnpm db:migrate:create -- <migration_name>` (runs `prisma migrate diff --from-migrations database/migrations --to-schema database/schema --script` into a new timestamped folder, or from empty when no migrations exist). Review it.
3. Append hand-written SQL (RLS, partial indexes, triggers, constraints) for new tenant tables — follow the helper block at the end of `init` migration.
4. Apply: `pnpm db:migrate:deploy`; verify with tests (`pnpm --filter @scaleon/database test` with `TEST_DATABASE_URL`).
5. Commit schema + migration together. Never edit applied migrations.

## 6. Seeding (system data only)

`pnpm db:seed` (idempotent upserts):
- All permissions from `@scaleon/permissions` catalog into `permissions`.
- Platform roles (`platform_super_admin`, `platform_support_admin`, `platform_billing_admin`) + their `role_permissions` (organization_id NULL). Organization role templates live in code and are cloned per organization at creation (not seeded as org rows).
- Feature catalog (`features`) + default plan (`plans`/`plan_features`).
- Platform settings (`product_name`, `support_email`, defaults).
- No users, no organizations, no demo/business data.

## 7. Performance & operations

- Connection pooling: PgBouncer transaction mode compatible thanks to transaction-local `set_config(..., true)`.
- Statement timeout 5 s default (API session), 15 s for report jobs; lock timeout 3 s.
- `ANALYZE` after large imports; indexes reviewed with `EXPLAIN` for new list queries.
- Growth path: partition very large event/audit tables by month when they exceed ~50M rows; archive old outbox published rows (purge job keeps 30 days).
- Backup/restore in `docs/DEPLOYMENT_GUIDE.md` §6.

## Prompt 1 migration

`database/migrations/20261220000001_platform_core/migration.sql` (expand-only, additive):

- `organizations`: `description`, `business_type`, `website`, `contact_email`, `contact_phone`, `address_line1`, `address_line2`, `city`, `state`, `postal_code`, `country`, `logo_url`, `working_days` (JSONB).
- `organization_settings`: `time_format`, `brand_secondary_color`, `default_role_key`.
- `departments`: `description`.
- `teams`: `objectives`, `status`, `visibility`.
- `organization_invitations`: `team_id` (+ index), `last_sent_at`, `revoked_at`.

Apply with `pnpm db:migrate:deploy`, then `pnpm db:seed` (system permissions, roles, plans, features, platform settings — no business data). Regenerate the Prisma client with `pnpm db:generate` if the client is out of date.

Seed rules: the seed creates only catalog/system rows (permissions, role templates, platform roles, subscription plans, feature entitlements, platform settings). It never creates users, organizations, departments, teams, invitations or other business records.
