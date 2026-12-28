# Architecture Decision Records

| ADR | Title | Status |
| --- | --- | --- |
| [ADR-001](ADR-001-modular-monolith-monorepo.md) | Modular monolith in a pnpm monorepo | Accepted |
| [ADR-002](ADR-002-multi-tenancy-shared-schema-rls.md) | Multi-tenancy: shared schema + `organization_id` + PostgreSQL RLS | Accepted |
| [ADR-003](ADR-003-authentication-sessions.md) | Authentication: opaque server-side sessions + Argon2id | Accepted (impl. P1) |
| [ADR-004](ADR-004-authorization-rbac.md) | Authorization: code permission catalog + DB roles + scoped assignments | Accepted |
| [ADR-005](ADR-005-database-prisma.md) | PostgreSQL 18 + Prisma 7, SQL migrations, multi-file schema | Accepted |
| [ADR-006](ADR-006-async-jobs-outbox.md) | Transactional outbox + BullMQ on Valkey-compatible queue | Accepted |
| [ADR-007](ADR-007-rest-api-standards.md) | REST `/api/v1`, zod contracts, single error envelope | Accepted |
| [ADR-008](ADR-008-frontend-nextjs.md) | Frontend: Next.js App Router + Tailwind 4 + Radix primitives | Accepted |
| [ADR-009](ADR-009-ai-architecture.md) | Provider-agnostic tool-using AI orchestration, self-hosted default | Accepted (impl. P5) |
| [ADR-010](ADR-010-voice-ai-architecture.md) | Voice-first pipeline over WebSocket; LiveKit Agents as scale-out option | Accepted (impl. P5) |
| [ADR-011](ADR-011-file-storage.md) | File storage: S3-compatible adapter + local driver | Accepted (impl. P1/P2) |
| [ADR-012](ADR-012-testing-quality.md) | Testing & quality gates: Vitest, Supertest, real PostgreSQL, Playwright, CI | Accepted |
| [ADR-013](ADR-013-workspace-tooling.md) | pnpm workspaces with recursive scripts | Accepted |
| [ADR-014](ADR-014-panel-ui-design-direction.md) | Light-only 3D panel UI, self-hosted OFL fonts, dev-only axe-core | Accepted |

## Adding an ADR

Copy the structure of an existing record: Title, Status, Date, Context, Options (at least two with trade-offs), Decision, Consequences. Number sequentially as `ADR-NNN-title.md`, add it to this index and to `docs/SYSTEM_ARCHITECTURE.md` if it changes the baseline.

Superseding an ADR: never edit history silently — create a new ADR and mark the old one `Superseded by ADR-NNN`.
