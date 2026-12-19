# ADR-001: Modular monolith in a pnpm monorepo

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

ScaleOn OS is a multi-tenant agency SaaS with 38 modules and a voice-first AI layer. The team is small, the domain is broad, and the product must be simple to build, test and deploy while staying modular enough to split services later. Requirements: strong tenant isolation, background jobs, AI orchestration, free-first open-source stack.

## Options

| Option | Pros | Cons | Risks |
| --- | --- | --- | --- |
| **A. Modular monolith** — one API codebase with strict module boundaries, one worker, one web app, shared packages | Simple transactions across modules; one deploy; fast local dev; easy refactors; event-driven internally via outbox; boundaries enforceable by lint/tests | Single deploy unit for API; module discipline depends on review | Module coupling if boundaries ignored — mitigated by dependency rules + import checks |
| B. Microservices per domain | Independent scaling/deploys | Distributed transactions, network failure modes, 9+ services to run locally, far higher ops cost, slower delivery for a small team | Over-engineering; operational overhead; inconsistent data |
| C. Next.js full-stack only (route handlers + server actions) | One app | Weak long-running job story, coupling UI to domain logic, harder to expose APIs to workers/AI/voice gateway | Scaling and background job friction |
| D. Buy an off-the-shelf ERP/agency suite | Faster feature parity | No voice-first AI, tenant model not controllable, licence cost, data lock-in | Product cannot differentiate |

## Decision

Choose **A**: a modular monolith structured as a pnpm workspace:

- `apps/api` — NestJS 12 modular API (`/api/v1`), modules per bounded context.
- `apps/web` — Next.js 16 App Router frontend.
- `apps/worker` — Node.js BullMQ worker for outbox dispatch and async jobs.
- `packages/*` — shared types, validation, permission catalog, UI, config, shared utilities.
- `database` — Prisma schema, SQL migrations, seeds and tenant-scoped client helpers.

Modules communicate through in-process service interfaces, domain events (transactional outbox) and a shared foundation layer. Services can later be extracted along module boundaries without rewriting domain logic.

## Consequences

- One PostgreSQL transaction can cover a module's writes + audit + outbox — reliable and simple.
- Deployment is a small set of containers (web, api, worker, postgres, valkey) runnable via Docker Compose.
- We must actively enforce module boundaries (documented rules in `docs/MODULE_DEPENDENCIES.md`, review checklist, later import-boundary tests).
- Scaling is vertical first, then horizontal replicas of stateless API/worker containers.
