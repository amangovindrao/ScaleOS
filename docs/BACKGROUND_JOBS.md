# Background Jobs & Event Processing

Decision record: `docs/DECISIONS/ADR-006-async-jobs-outbox.md`.
Foundations implemented: `outbox_events`, `processed_events`, `background_jobs` tables; `packages/shared` idempotency/cursor helpers; `apps/worker` bootstrap with BullMQ `system` queue and graceful shutdown.

## 1. When work goes to a background job

Move work off the request path when it: calls an external network service, processes files, generates PDFs, fans out to many recipients, runs longer than ~1 s, must be retried, or is scheduled. The API commits the domain change + outbox event and returns immediately; the worker does the rest.

## 2. Architecture

```
API transaction ──▶ outbox_events (pending)
                         │ dispatcher (worker, every 2s or SKIP LOCKED loop)
                         ▼
                   BullMQ queue (jobId = outbox event id)
                         │
                         ▼
                   consumer: withTenant(org) { if processed_events insert succeeds → do work }
                         │
                         ▼
                   mark outbox published / failed
```

- **Queues:** `system`, `default`, `notifications`, `emails`, `documents`, `integrations`, `automation`, `analytics`, `ai`.
- **Job payload contract:** `{ eventId, eventType, eventVersion, organizationId, occurredAt, correlationId, causationId, payload }` (same as `EventEnvelope`).
- **Direct jobs** (not domain events) are allowed for internal worker tasks (cleanup, exports); they are also recorded in `background_jobs`.
- **Scheduler:** BullMQ repeatable jobs (or a scheduler loop) for cron-like tasks per organization timezone (reminders every minute, overdue invoices hourly, leave accrual monthly, trials expiring hourly, cleanup nightly).

## 3. Job lifecycle & statuses

`background_jobs.status`: `queued` → `active` → `completed` | `failed` → (retry) | `cancelled` | `dead_letter`.

| Column | Purpose |
| --- | --- |
| `queue_name`, `job_name` | Routing |
| `bull_job_id` | BullMQ job id (outbox event id when event-driven) |
| `idempotency_key` | Unique for direct jobs (`unique (queue_name, idempotency_key)` where not null) |
| `payload` | JSON (redacted of secrets) |
| `attempts`, `max_attempts` | Retry accounting |
| `last_error` | Code + message (no stack) |
| `scheduled_at`, `started_at`, `finished_at` | Timing |
| `organization_id` | Tenant scope (nullable only for platform maintenance jobs) |

Outbox `status`: `pending` → `processing` → `published` | `failed` → `dead_letter`.

## 4. Retry & failure handling

- BullMQ attempts: 5; backoff exponential starting 5 s with jitter; `removeOnComplete: { count: 1000 }`.
- Permanent errors (`VALIDATION_FAILED`, `FORBIDDEN`, `NOT_FOUND`, `FEATURE_NOT_ENTITLED`) → dead-letter immediately (no pointless retries).
- Dead-letter jobs remain queryable (`GET /api/v1/platform/jobs?status=dead_letter` in P1/P4 admin tooling) with a retry endpoint; alert on count > 0 sustained.
- Dispatcher crash after enqueue but before marking published: BullMQ `jobId` dedupe prevents a second active job; after completion the sweep marks outbox published by checking job state (completed → published). If job failed terminally → outbox dead_letter.
- Consumers must be idempotent: insert into `processed_events (consumer_name, event_id)` first inside the same transaction as the work.
- Poison messages: after max attempts, moved to dead-letter; no infinite loops (workflow guard covered in M30).

## 5. Outbox table details

`outbox_events`: `id` (UUIDv7, also the event id), `organization_id` (nullable for platform events), `event_type`, `event_version` (default 1), `aggregate_type`, `aggregate_id`, `payload` jsonb, `correlation_id`, `causation_id`, `occurred_at`, `status`, `attempts`, `last_error`, `processed_at`. Index on `(status, occurred_at)` where status = 'pending' for fast claim.

## 6. Worker container

- Entry `apps/worker/src/main.ts`: loads config (zod-validated env), creates Redis connection from `REDIS_URL` (Valkey-compatible), registers workers per queue, handles `SIGINT`/`SIGTERM` with `worker.close()` and connection quit.
- If `REDIS_URL` is missing → exits with clear error code and message (does not crash-loop silently).
- Health for containers: worker writes a heartbeat key (`scaleos:worker:heartbeat`) and exposes no HTTP port initially; container healthcheck uses `node dist/healthcheck.js` (planned when deployed with Docker).
- Concurrency per queue configurable via env (`WORKER_CONCURRENCY`).
- Logs: JSON with `queue`, `jobId`, `jobName`, `organizationId`, `eventId`, `attempt`, `durationMs`, `outcome`.

## 7. Environment

| Variable | Required | Description |
| --- | --- | --- |
| `REDIS_URL` | Worker yes; API optional | e.g. `redis://localhost:6379` (Valkey recommended) |
| `OUTBOX_POLL_INTERVAL_MS` | No (default 2000) | Dispatcher poll interval |
| `WORKER_CONCURRENCY` | No (default 5) | Jobs per worker |
| `JOB_MAX_ATTEMPTS` | No (default 5) | Retry cap |

## 8. Testing

- Unit: job handler logic with fake dependencies; idempotency helper (`processed_events` dedupe semantics); retry classification (`isRetryableError`).
- Integration (requires `REDIS_URL` + `TEST_DATABASE_URL`): enqueue → process → outbox published; duplicate event delivered twice → side effect once. Skipped with explicit message when env is absent.
- This setup's machine has no Redis/Valkey; integration test is written to skip and CI provisions a Valkey service container.
