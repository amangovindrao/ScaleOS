# Project Audit — Repository Assessment

Date of assessment: 2026-12-20
Assessed by: setup phase (automated architectural audit)

## 1. What existed before this setup

| Area | Finding |
| --- | --- |
| Repository root | Contained only the `.mlai/` harness folder (attachments, session metadata). No application files. |
| Git | **Not a git repository** at assessment time (`git status` returned "not a git repository"). The setup phase runs `git init` and records an initial commit; no remote is configured. |
| Existing code | None. No `package.json`, no `src/`, no tests, no configuration. |
| Database | No schema, no migrations, no seed data. |
| Documentation | None. |
| Brand assets | No logo, wordmark, palette or typography files present. See "Branding gap" below. |
| CI/CD | None. |
| Secrets | No `.env` files present. `.env.example` documents every variable the foundation needs. |

## 2. Machine and toolchain available at setup time

| Tool | Version / status |
| --- | --- |
| OS | Windows (x86_64), shell commands run in Git Bash / POSIX shell |
| Node.js | v26.14.0 (LTS floor required by Prisma 7 and Next.js 16 is >= 24) |
| pnpm | 10.33.2 (chosen package manager — see ADR-013) |
| npm | 11.3.0 |
| bun | 1.4.2 (available, not used) |
| Docker | CLI present (`C:/Program Files/Docker/Docker/resources/bin/docker`); **daemon not running / not reachable** during setup |
| PostgreSQL | PostgreSQL 18 binaries installed under `C:/Program Files/PostgreSQL/18/bin`. An existing server listens on `localhost:5432` but requires a password that is not known to the workspace, so it was **not modified or used**. |
| Ephemeral PostgreSQL | A project-local throw-away cluster (initdb, trust auth, port 55432) was created under a temporary folder to verify migrations, seed data and row-level-security tests, then removed. |
| Redis / Valkey | Not installed and not listening on `6379`. Queue integration therefore could not be exercised end-to-end; worker logic is unit-tested and the compose file provisions Valkey for local use. |
| Network | npm registry reachable (package metadata and installs verified). `api.github.com` returned HTTP 000 from the sandbox shell; license facts for JS dependencies were read from npm registry metadata instead of GitHub and upstream license files could not be re-fetched. |
| Paid services / credentials | None available and none required. Nothing in the foundation calls a paid API. |

## 3. Existing architecture and technical debt

None. This is a greenfield project; no legacy constraints, no migration of existing data and no backwards-compatibility obligations.

## 4. Risks identified

| Risk | Severity | Mitigation taken in this setup |
| --- | --- | --- |
| Local PostgreSQL 5432 credentials unknown; `docker compose` daemon not running | High (blocks local runtime DB) | `.env.example` and `infrastructure/docker-compose.yml` provide a reproducible PostgreSQL 18 + Valkey stack; migrations and seeds are committed as SQL and verified against an ephemeral PostgreSQL 18 cluster. The developer only needs to start compose or supply a `DATABASE_URL`. |
| Redis absent locally | Medium | Worker starts only when `REDIS_URL` is configured and fails fast with a clear message otherwise; queue code paths are unit-tested. |
| No official brand assets | Medium | Design tokens use a neutral provisional palette and a text wordmark. Nothing claims to be an official logo. See `docs/DESIGN_SYSTEM.md` §Brand assets. |
| Voice/AI runtime requires local model weights and extra downloads | Medium | AI and voice components are provider-abstracted and deferred to the final implementation prompt. Nothing in the foundation downloads models or calls AI APIs. |
| Large module surface (38 modules) invites coupling | High | Modules are grouped into bounded contexts with an explicit dependency map and event contracts (`docs/MODULE_DEPENDENCIES.md`); code-level boundaries are enforced by package/module structure. |
| Prisma 7 + PostgreSQL RLS interaction | Medium | RLS is enabled and forced in raw SQL inside migrations; tenant context is set per transaction via `set_config(..., true)`; integration tests prove isolation. |
| `api.github.com` not reachable from the sandbox | Low | License review relies on npm metadata for JS packages and on upstream project statements for non-JS components; those entries are flagged "verify before adoption" in the open-source register. |

## 5. Branding gap

The request instructs not to invent a new brand identity and to use existing official ScaleOn assets when present. None were present in the repository. The foundation therefore:

- Uses the product name **ScaleOn OS** as text only.
- Places a clearly labelled placeholder area for the logo in `apps/web/public/brand/` and a documented token contract for brand colours/typography.
- Uses provisional, neutral, accessible colour tokens that can be replaced by the official brand palette without touching component code.

Replacing the palette is a token-file edit (`packages/ui/src/tokens.css`).

## 6. Decisions taken because of these findings

1. **pnpm workspaces** monorepo with three apps (`web`, `api`, `worker`) and shared packages — no Turborepo/Nx needed at this size (ADR-013).
2. **PostgreSQL + Prisma 7** with multi-file schema and SQL migrations (ADR-005).
3. **Project-local verification database** was used instead of the user's password-protected PostgreSQL on 5432 — no existing database was touched.
4. **Valkey** (BSD-3-Clause) is the recommended Redis-compatible server for the job queue instead of Redis (license changed away from OSI-approved open source) (ADR-006).
5. **No UI screens beyond a single system-status page** that reads real API endpoints — the request forbids disconnected mock screens.
