# ADR-006: Transactional outbox + BullMQ on a Valkey-compatible queue

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Many operations must not run inside the HTTP request: sending emails, generating PDFs, syncing integrations, reminders, scheduled reports, workflow runs, AI batch jobs, overdue detection. Module-to-module side effects must be reliable: a "deal won" event must never be lost if the queue is down at commit time, and must never be delivered twice with side effects if a job is retried.

## Options

| Option | Delivery guarantee | Ops footprint | Free/OSS licensing |
| --- | --- | --- | --- |
| **A. Transactional outbox in PostgreSQL + BullMQ workers on a Valkey-compatible server** | At-least-once; events survive queue outages; idempotent consumers | PostgreSQL + one queue container | BullMQ MIT; Valkey BSD-3-Clause (Redis changed to non-OSI licensing in 2024) |
| B. pg-boss (queue inside PostgreSQL) | At-least-once; no extra container | Smallest — PostgreSQL only | MIT |
| C. Direct BullMQ enqueue from request handlers | At-most-once if enqueue fails after commit; dual-write inconsistency | PostgreSQL + queue | MIT + Valkey |
| D. Cloud queue (SQS/PubSub) | Strong | Vendor lock-in, cost | Not free-first |

## Decision

Choose **A**:

- Domain changes write `outbox_events` **in the same transaction** as the change (and `audit_events` when applicable).
- API container may enqueue non-critical jobs directly (e.g., "generate export") using BullMQ; anything other modules depend on goes through the outbox.
- **Outbox dispatcher** (in `apps/worker`): periodically claims pending rows with `FOR UPDATE SKIP LOCKED`, publishes a BullMQ job whose `jobId` equals the outbox event id (BullMQ dedupes active/waiting duplicates), then marks the row `published`. The job consumer marks processed only after success; periodic sweep marks `published` rows whose job completed.
- **Queues** (named by domain): `default`, `notifications`, `emails`, `documents`, `integrations`, `automation`, `analytics`, `ai`. Each job carries `organizationId` and event metadata; consumers run inside `withTenant`.
- **Idempotency:** consumers insert `(consumer_name, event_id)` into `processed_events` inside their transaction; duplicate deliveries become no-ops. Write tools and payment webhooks also accept explicit `idempotency_key`.
- **Retries:** exponential backoff with jitter, bounded attempts, then dead-letter (job status row `background_jobs.status = dead_letter`, visible to admins, alert-worthy).
- **Connection:** `REDIS_URL` points at any Redis-protocol server; recommended server is Valkey (BSD-3-Clause). TLS and password supported via URL.
- Health: `/readyz` includes queue check; API still serves synchronous requests when queue is down (outbox accumulates).

## Consequences

- No lost domain events across queue outages; replay is safe.
- Additional tables (`outbox_events`, `processed_events`, `background_jobs`) and a dispatcher to operate.
- BullMQ requires Redis-protocol server; local compose provides Valkey. Tests that need the queue require it; unit tests use in-memory fakes.
- pg-boss stays a viable fallback if deployment simplicity ever outweighs Redis features — the outbox contract isolates that choice.
