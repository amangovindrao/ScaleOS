# System Architecture

Status: Baseline architecture for ScaleOn OS. Related decisions: `docs/DECISIONS/ADR-001` … `ADR-013`.

## 1. Context (C4 Level 1)

```mermaid
C4Context
    title ScaleOn OS — System Context
    Person(internalUser, "Agency user", "Owner, manager, employee, HR, finance")
    Person(clientUser, "External collaborator", "Client or contractor with scoped access")
    Person(platformAdmin, "ScaleOn platform staff", "Super admin / support")
    System(scaleon, "ScaleOn OS", "Multi-tenant agency operating system: CRM, delivery, marketing, HR, finance, analytics, AI")
    System_Ext(email, "Email provider (SMTP/API)", "Transactional and marketing email")
    System_Ext(oauth, "OAuth providers", "Google / Microsoft sign-in (optional)")
    System_Ext(extApis, "Third-party services", "Calendar, payment gateways, messaging, ad platforms")
    System_Ext(aiRuntime, "AI model runtime", "Self-hosted LLM, STT and TTS servers")
    Rel(internalUser, scaleon, "Uses via web or voice")
    Rel(clientUser, scaleon, "Uses via client portal")
    Rel(platformAdmin, scaleon, "Administers tenants")
    Rel(scaleon, email, "Sends email")
    Rel(scaleon, oauth, "Verifies identity (optional)")
    Rel(scaleon, extApis, "Integrates via connectors")
    Rel(scaleon, aiRuntime, "Streams prompts, audio")
```

Trust boundaries: browser ↔ ScaleOn edge (TLS, session cookie); ScaleOn API ↔ AI runtime (internal network, no tenant secrets in prompts beyond authorised data); ScaleOn ↔ external SaaS (outbound, per-organization credentials stored as secret references).

## 2. Containers (C4 Level 2)

```mermaid
C4Container
    title ScaleOn OS — Container View
    Person(user, "User", "Browser / mic")
    Container(web, "Web app", "Next.js 16, React 19, Tailwind 4", "UI, design system, auth pages, voice client")
    Container(api, "API service", "NestJS 12 (REST, /api/v1)", "Auth, tenancy, RBAC, domain modules, AI orchestrator endpoints")
    Container(worker, "Worker service", "Node.js + BullMQ", "Outbox dispatcher, scheduled and async jobs, integration sync")
    ContainerDb(pg, "PostgreSQL 18", "Primary datastore, RLS", "All tenant and platform data")
    ContainerDb(valkey, "Valkey / Redis", "Queue broker + short-lived cache", "BullMQ queues, rate-limit/cache")
    Container(ai, "AI runtime", "Ollama / vLLM + STT + TTS", "Self-hosted models; provider-agnostic")
    Container(store, "Object storage", "Local FS (dev) or S3-compatible", "Files, audio, generated documents")
    Rel(user, web, "HTTPS")
    Rel(web, api, "HTTPS /api/v1 (proxied same-origin)")
    Rel(api, pg, "SQL via Prisma + pg adapter; SET LOCAL tenant context")
    Rel(api, valkey, "Enqueue jobs, cache, rate limits")
    Rel(api, store, "Presigned uploads / downloads")
    Rel(api, ai, "HTTPS/WebSocket (internal)")
    Rel(worker, pg, "Outbox polling, job state")
    Rel(worker, valkey, "Consume queues")
    Rel(worker, store, "File processing")
    Rel(worker, ai, "Embeddings, transcription (async jobs)")
```

### Container responsibilities

| Container | Code location | Owns | Must not |
| --- | --- | --- | --- |
| Web | `apps/web` | Rendering, client state, calling the API, streaming audio UI | Query the database, hold secrets, enforce authorization as the only check |
| API | `apps/api` | Auth, tenant context, authorization, business rules, sync request validation, audit writes, outbox writes | Run long jobs inline |
| Worker | `apps/worker` | Queue consumers, outbox dispatch, schedules, retries, dead-letter handling | Bypass tenant context or permission rules |
| Shared packages | `packages/*` | Types, validation, permission catalog/evaluator, UI primitives, config | Import app code |
| Database package | `database` | Prisma schema, migrations, seed, tenant-scoped client helpers | Contain business logic |

## 3. Data flows

### 3.1 Typical authenticated request

1. Browser calls `/api/v1/<resource>` (same origin; Next.js rewrites or reverse proxy forwards `/api/*` to the API container).
2. API resolves the session cookie → user (`sessions`), resolves the active organization (`x-organization-id` header or session's `active_organization_id`) → verifies an active `organization_memberships` row.
3. Request-scoped `TenantContext` (userId, organizationId, membershipId, permission set, requestId) is created.
4. Authorization guard evaluates the required permission (`@RequirePermission('crm.leads.read')`) against the cached permission set for the request.
5. Handler executes inside `withTenant(prisma, organizationId, tx => …)`: Postgres `app.current_org_id` is set with `set_config(..., true)` so RLS filters every row. Domain change + `audit_events` + `outbox_events` are written in the same transaction.
6. Response uses the standard envelope; errors use `{ "error": { code, message, details, requestId } }`.

### 3.2 Event-driven side effects (outbox)

```mermaid
sequenceDiagram
    participant API
    participant PG as PostgreSQL
    participant Worker as Outbox dispatcher
    participant Q as Valkey/BullMQ
    participant Consumer as Job consumer
    API->>PG: BEGIN; domain write + outbox_events + audit_events; COMMIT
    Worker->>PG: claim pending outbox rows (FOR UPDATE SKIP LOCKED)
    Worker->>Q: enqueue job (jobId = outbox event id, idempotent)
    Q->>Consumer: deliver
    Consumer->>PG: process inside withTenant(org); INSERT processed_events
    Consumer-->>Worker: ok → mark outbox published
```

Guarantees: **at-least-once delivery**, **idempotent consumers** (dedupe on `(consumer_name, event_id)`), ordering per aggregate is best-effort via outbox `id`. Failure → retry with backoff → dead-letter status recorded in `background_jobs` / outbox row.

### 3.3 AI / voice request flow

Voice client streams microphone audio over WebSocket to the API (or dedicated voice gateway in the same process initially). API orchestrates: STT → LLM with tool definitions → tool execution through permission-checked services under the same `TenantContext` → TTS streaming back. Full design: `docs/AI_ARCHITECTURE.md`, `docs/VOICE_AI_ARCHITECTURE.md`.

## 4. Scalability model

- **Stateless API and web containers** → scale horizontally behind a load balancer; sessions live in PostgreSQL, not in memory.
- **Worker** scales by queue concurrency; BullMQ ensures a job is processed by one worker (visibility/lock), consumers remain idempotent.
- **Database** is the consistency boundary. Start with one primary + connection pooling (PgBouncer in production) — no read replicas until measured need.
- **Target planning assumptions** (assumptions, to be validated in load tests): 5,000 organizations, 100k users, 500 concurrent users, p95 API < 300 ms for CRUD, 99.9% monthly API availability. At ~50–200 agencies this design is comfortably within a single PostgreSQL primary.
- **Vertical limits**: RLS adds a predicate per query; indexes always lead with `organization_id` on tenant tables.

## 5. Failure modes and degradation

| Dependency down / slow | Behaviour | Mitigation |
| --- | --- | --- |
| PostgreSQL unavailable | API `/healthz` stays up (process alive), `/readyz` returns 503; data endpoints return 503 `SERVICE_UNAVAILABLE` | Connection pool limits, timeouts, retry with jitter on transient connection errors, alert on readiness |
| Valkey/Redis unavailable | API remains usable for synchronous features; enqueue fails → outbox row stays `pending` so no side effect is lost; `/readyz` reports degraded queue | Outbox pattern decouples commit from dispatch; worker reconnects with backoff; dead-letter alert |
| Worker down | Jobs accumulate in queues/outbox; sync flows unaffected | Queue depth alert; worker restarts; idempotent replay |
| AI runtime unavailable | Assistant endpoints return 503 with friendly message; rest of OS unaffected | Timeouts + circuit breaker; text fallback; provider abstraction |
| Object storage unavailable | Uploads/downloads fail cleanly; metadata never left in `ready` | Status transitions (`pending` → `ready`), orphan cleanup job |
| External integration failing | Connector marked `error`, last success preserved, backoff retries | Per-connection circuit breaker, surfaced in integration UI |
| Email provider down | Outbox/queue retries; notification row stays visible in-app | Retries with backoff, dead-letter visibility |
| Slow query/lock contention | Statement timeout + `lock_timeout`; request times out with 503/504 envelope | Indexes, bounded transactions, background jobs |

## 6. Security boundaries

- All tenant data tables carry `organization_id` + PostgreSQL RLS (forced) as defence in depth alongside application-level checks.
- Platform operations (login lookup, platform admin) use an explicit, narrowly scoped `withPlatformAccess` helper that is audited.
- Secrets are referenced via environment variables / secret manager references; `integration_connections.config` never stores raw secrets.
- No direct database access from the browser.

## 7. Observability & SLOs

- Structured JSON logs (pino) with `requestId`, `organizationId`, `userId`, route, status, duration; secret redaction.
- Health endpoints: `GET /healthz` (liveness, no dependencies) and `GET /readyz` (DB + queue readiness with per-check detail).
- Baseline SLOs (to be instrumented in later prompts): API availability 99.9% / 28 days; p95 latency < 300 ms for core CRUD; burn-rate alerting at 2% budget in 1h and 5% in 6h. Runbook template lives in `docs/DEPLOYMENT_GUIDE.md`.
- No external monitoring service is required; metrics endpoint (`/metrics`, Prometheus format) is planned for the analytics/hardening prompt.

## 8. Deployment topology (logical)

```mermaid
flowchart LR
    U[Browser] -->|HTTPS| LB[Reverse proxy / TLS]
    LB -->|"/"| W[web container]
    LB -->|"/api/*"| A[api container]
    A --> P[(PostgreSQL)]
    A --> V[(Valkey)]
    WK[worker container] --> P
    WK --> V
    A --> S[(Object storage)]
    WK --> S
    A --> AI[AI runtime]
    WK --> AI
```

Docker Compose for local development (`infrastructure/docker-compose.yml`); container images in `infrastructure/docker/`. See `docs/DEPLOYMENT_GUIDE.md`.

## 9. Technology choices summary

| Concern | Choice | ADR |
| --- | --- | --- |
| Repo shape | pnpm workspaces, modular monolith | ADR-001, ADR-013 |
| Tenancy | Shared schema + `organization_id` + RLS | ADR-002 |
| Auth | Opaque server sessions + Argon2id | ADR-003 |
| Authorization | Code-defined permission catalog + DB roles | ADR-004 |
| Data | PostgreSQL + Prisma 7, SQL migrations | ADR-005 |
| Async | Transactional outbox + BullMQ on Valkey | ADR-006 |
| Web | Next.js App Router + Tailwind 4 + Radix primitives | ADR-008 |
| API | REST `/api/v1`, zod contracts, standard error envelope | ADR-007 |
| AI | Provider-agnostic orchestrator, tool calling, self-hosted default | ADR-009, ADR-010 |
| Files | Storage adapter (local FS / S3-compatible) | ADR-011 |
| Package manager | pnpm workspaces, recursive scripts | ADR-013 |
