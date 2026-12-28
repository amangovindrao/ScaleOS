# Deployment Guide

Target: any Linux host or container platform with Docker (self-hosted VPS, managed containers, Kubernetes later). Nothing here requires a paid service. Local development uses the same topology with Compose.

## 1. Components & images

| Service | Image build | Port | Notes |
| --- | --- | --- | --- |
| `web` | `infrastructure/docker/web.Dockerfile` | 3000 | Next.js; env `API_INTERNAL_URL` points to `http://api:3001` |
| `api` | `infrastructure/docker/api.Dockerfile` | 3001 | NestJS; runs migrations as a separate release step, not on every replica boot |
| `worker` | `infrastructure/docker/worker.Dockerfile` | — | BullMQ workers + outbox dispatcher |
| `postgres` | `postgres:18-alpine` (official) | 5432 | Persistent volume; backups required |
| `valkey` | `valkey/valkey:8-alpine` (BSD-3-Clause) | 6379 | Queue/cache; persistent volume optional (queue durability in Postgres outbox) |
| reverse proxy | Caddy/Nginx/Traefik | 80/443 | TLS termination; routes `/api/*` and `/ws/*` to `api`, `/` to `web` |
| AI runtime (P5, optional) | Ollama / vLLM + STT/TTS containers | internal | Not required for core product |

## 2. Local development

```bash
# 1. Install dependencies (Node >= 24, pnpm 10)
pnpm install

# 2. Configure environment
cp .env.example .env   # edit DATABASE_URL if not using the compose defaults

# 3. Start infrastructure (PostgreSQL 18 + Valkey)
docker compose -f infrastructure/docker-compose.yml up -d

# 4. Generate client, apply migrations, seed system data
pnpm db:generate
pnpm db:migrate:deploy
pnpm db:seed

# 5. Run everything
pnpm dev            # api (3001) + worker + web (3000) in parallel workspaces
# or individually: pnpm dev:api | pnpm dev:worker | pnpm dev:web
```

Open http://localhost:3000 — the foundation page shows live status from `/healthz`, `/readyz` and `/api/v1/system/info`.

Without Docker: use any PostgreSQL ≥ 16 and any Redis-protocol server (set `DATABASE_URL`, `REDIS_URL`), or run PostgreSQL binaries directly.

## 3. Production topology

```
Internet ──TLS──▶ reverse proxy ──/──▶ web (replicas ≥ 1)
                              └──/api/*, /ws/*──▶ api (replicas ≥ 2)
                                                    ├──▶ PostgreSQL (primary; PgBouncer transaction pooling recommended)
                                                    ├──▶ Valkey
                                                    ├──▶ object storage (S3-compatible, optional local volume)
                                                    └──▶ AI runtime (P5)
                                 worker (replicas ≥ 1) ──▶ PostgreSQL + Valkey + object storage
```

- **Web and API are stateless** (sessions in PostgreSQL). Scale horizontally behind the proxy.
- **Worker** can scale by replicas; BullMQ gives single delivery per job; all consumers are idempotent.
- **WebSocket voice/chat** needs sticky routing by session or shared pub/sub when API has multiple replicas (P3/P5 design) — for single replica it works out of the box.

## 4. Release procedure

1. Build and tag images (`docker build -f infrastructure/docker/api.Dockerfile -t scaleon-api:<version> .`, same for web/worker).
2. Run migrations as a one-off job: `pnpm db:migrate:deploy` (uses `DATABASE_URL`), then idempotent `pnpm db:seed`.
3. Roll API, worker, web containers (web can roll first for compatible releases).
4. Verify: `GET /healthz` 200, `GET /readyz` 200 with database up, `/api/v1/system/info` returns expected version; sign-in smoke test.
5. Watch error logs and dead-letter counts for 15 minutes.

**Rollback:** application code → redeploy previous image tags. Database → migrations are forward-only; keep backward-compatible migrations in the previous release (expand/contract pattern), and if a destructive migration fails restore from backup (Section 6). Never edit an applied migration.

## 5. Configuration & secrets

- All configuration through environment variables documented in `docs/ENVIRONMENT_VARIABLES.md` and `.env.example`. No secrets in the repository or images.
- `APP_ENCRYPTION_KEY` (32 random bytes, base64) protects integration credentials at rest — back it up in the secret manager separately from the database; losing it makes stored connector credentials unrecoverable (they must be reconnected).
- TLS certificates managed by the reverse proxy (e.g., Caddy automatic HTTPS or certbot).

## 6. Backup & restore

- **Backups:** nightly `pg_dump -Fc` via `scripts/backup-db.sh` (cron/systemd timer or container sidecar) to off-host encrypted storage; retention 30 daily + 12 monthly. For RPO ≤ 15 min, enable WAL archiving (`archive_mode=on`, `archive_command` to object storage).
- **Restore drill:** monthly on a scratch database: `pg_restore --clean --if-exists -d <scratch_db> <backup.dump>`, run migrations check and a smoke query. Document actual RTO/RPO observed.
- **Storage:** S3-compatible buckets with versioning/lifecycle; local driver volumes included in host backup.
- **Secrets:** managed in secret manager/Vault; rotate `APP_ENCRYPTION_KEY` with re-encryption script (P5).

## 7. Monitoring, alerts & SLOs

- Health probes: liveness `GET /healthz`; readiness `GET /readyz` (database + queue).
- SLO targets: API availability 99.9%/28 days; p95 < 300 ms core CRUD; background job failure rate < 1% excluding dead-letters reviewed.
- Alert conditions (any monitoring stack, Prometheus-compatible `/metrics` planned): readiness failing > 2 min; 5xx rate > 2% over 5 min; dead-letter count > 0; outbox `pending` older than 5 min; disk > 80%; backup job failed.
- Logs: JSON stdout collected by the host log driver.

## 8. Runbook template (required for every alert)

1. **Summary** — what users experience.
2. **Impact** — affected surfaces/tenants.
3. **Dashboards/logs** — queries (`level=error`, request ids).
4. **Diagnosis steps** — check `/readyz` per-check details; DB connections; Valkey ping; outbox backlog; worker heartbeat.
5. **Mitigations (exact commands)** — restart container (`docker compose restart api`), scale replicas, drain queue, fail over proxy, restore plan.
6. **Escalation** — on-call owner.
7. **Rollback** — previous image tag / forward-fix migration.

## 9. Security hardening checklist

- Reverse proxy: HSTS, TLS 1.2+, request body limits, rate limit at edge for public endpoints.
- Containers run as non-root (`node` user), read-only root filesystem where possible, no Docker socket mount.
- Database not exposed publicly; least-privilege DB role in production (application role with DML only; migrations run with owner role).
- Firewall: only 80/443 public; AI runtime internal only.

## Prompt 1: migrate, seed, bootstrap and run

1. Set `DATABASE_URL` (and `.env` from `.env.example`). For local development start Postgres from `infrastructure/docker-compose.yml` or any reachable Postgres 15+.
2. Install and build shared packages: `pnpm install`, `pnpm --filter "./packages/**" build`, `pnpm --filter @scaleon/database build` (or root `pnpm build`).
3. Apply migrations: `pnpm db:migrate:deploy` (applies `20261220000000_init` and `20261220000001_platform_core`). Regenerate the Prisma client with `pnpm db:generate` if needed.
4. Seed system catalog only: `pnpm db:seed` (permissions, system role templates, platform roles, plans, features, settings). No demo organizations or users are created.
5. Create the first Platform Super Admin through the explicit bootstrap CLI (never public registration):

   ```bash
   pnpm platform:bootstrap -- --email owner@yourcompany.com --password "<strong password>" --firstName Ada --lastName Owner
   ```

   The password must satisfy the password policy; no credentials are hardcoded. The command records a `platform.bootstrap.completed` audit event.
6. Start API (`pnpm --filter @scaleon/api dev`, port 3001) and web (`pnpm --filter @scaleon/web dev`, port 3000; `/api/*` is rewritten to `API_INTERNAL_URL`).
7. Register a normal user at `/register`, sign in, create an organization, configure settings, invite members (invitation links are only delivered by email when `EMAIL_PROVIDER` is configured; otherwise the link is shown in the API/UI only when `AUTH_DEV_RETURN_TOKENS=true` in non-production).
8. Platform admin is available at `/platform` for users with platform-scope permissions.

Required environment for auth: `APP_WEB_URL`, `AUTH_COOKIE_SECURE` (`true` behind HTTPS), `AUTH_SESSION_TTL_HOURS` (default 168), optional `AUTH_COOKIE_DOMAIN`, `AUTH_DEV_RETURN_TOKENS` (development only). Email: `EMAIL_PROVIDER=none|resend`, `RESEND_API_KEY`, `EMAIL_FROM` — until configured, password reset and invitations report that email is not configured.
