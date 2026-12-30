# ScaleOs handbook

This file is the starting map for people and other AI systems. Read it first, then open the linked documents.

## What this product is

ScaleOs is a production workspace for freelancers and agencies. One signed-in account can run the commercial path:

Lead → proposal → client signs → deposit → project and tasks → time → change order → invoice → payment → reminder.

Brad is the core assistant. Each user talks to Brad by voice or chat. Brad can read that user's permitted workspace data, prepare changes, and collaborate with other users' Brad assistants.

## Apps

| App | Path | Role |
| --- | --- | --- |
| Web panel | `apps/web` | Freelancer and agency UI, Brad dock |
| API | `apps/api` | NestJS business API |
| Owner Console | `apps/console` | Super-admin UI, Super Brad |
| Console API | `apps/api/src/console` | Separate owner process |
| Worker | `apps/worker` | Background jobs |
| Database | `database` | Prisma schema, SQL migrations, RLS |

## How a request moves

1. The browser calls `/api/v1/...` with the session cookie and CSRF token.
2. `AuthGuard` loads the user, workspace and permissions.
3. Feature flags and permissions decide whether the route may run.
4. Services use `withTenant` so PostgreSQL row-level security scopes every query to the active workspace.
5. Writes that matter are audited.

## Where to read next

| Topic | File |
| --- | --- |
| Product vision | `docs/PRODUCT_VISION.md` |
| System architecture | `docs/SYSTEM_ARCHITECTURE.md` |
| Brad, voice, memory, collaboration | `docs/BRAD.md` |
| Code map | `docs/CODE_MAP.md` |
| Panel screens | `docs/PANEL_UI.md` |
| Design tokens | `docs/DESIGN_SYSTEM.md` |
| Money flow | `docs/MONEY_FLOW.md` |
| Security | `docs/SECURITY_ARCHITECTURE.md` |
| Owner Console | `docs/OWNER_CONSOLE.md` |
| Database | `docs/DATABASE_ARCHITECTURE.md` |
| Auth | `docs/AUTHENTICATION.md` |

## Local run

- Web: `http://localhost:3000`
- API: `http://127.0.0.1:3001`
- Owner Console: see `docs/OWNER_CONSOLE.md`

## Rules that other AI systems must keep

- Never invent workspace records. Read them through the API or Prisma with tenant scope.
- Never give Brad another user's private memory, key or chat.
- Super Brad in the Owner Console sees account summaries only, not customer content.
- Writes that change business data stay behind a yes/no confirmation, except showing an inbox item the user asked to see.
- UI stays light mode and uses ScaleOs tokens in `packages/ui/src/tokens.css`.
