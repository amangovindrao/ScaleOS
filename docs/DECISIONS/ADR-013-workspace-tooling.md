# ADR-013: pnpm workspaces with recursive scripts — no task-runner framework initially

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

The monorepo has 3 apps, 6 packages and a database package. We need fast installs, strict dependency resolution, a single lockfile, and simple task orchestration (`dev`, `build`, `lint`, `typecheck`, `test`) that works in Git Bash on Windows and in Linux CI. The build graph is small and shallow (packages build before apps).

## Options

| Option | Install speed / disk | Workspace protocol | Task orchestration | Added complexity |
| --- | --- | --- | --- | --- |
| **A. pnpm workspaces + root npm scripts calling `pnpm -r --if-present run <task>`** | Fast, content-addressed store | `workspace:*` | Explicit ordering via `pnpm --filter ...` where needed; full control | Minimal |
| B. pnpm + Turborepo | Same | Same | Remote/local caching, pipeline definitions | Extra config and dependency; caching pays off with many packages/build steps |
| C. pnpm + Nx | Same | Same | Generators, graph, caching | Heavy for 9 workspaces |
| D. npm workspaces | Slower, hoisting issues | `*` versions | None built-in | Weaker isolation |

## Decision

Choose **A**:

- `pnpm-workspace.yaml` lists `apps/*`, `packages/*`, `database`.
- Root scripts: `build` (builds packages in dependency order via `pnpm -r`), `dev:*`, `lint`, `typecheck`, `test`, `format`, `format:check`, `db:*` (generate/migrate/seed).
- Tooling versions pinned via root `devDependencies` and `packageManager` field; lockfile committed.
- Shared configs in `packages/config` (tsconfig bases, ESLint flat config, Prettier config).
- Node 24+ (CI uses Node 24 LTS; local Node 26 verified).
- Windows-safe scripts: no shell-specific syntax in `package.json` scripts (no `rm -rf`, no inline env assignment); Node scripts in `scripts/` when shell logic is needed.

## Consequences

- One `pnpm install` at root sets up everything; `workspace:*` guarantees local packages are linked.
- Ordering complexity is handled explicitly: `database` generates Prisma client first, then packages build, then apps.
- If build times grow, Turborepo can be layered on without changing the workspace layout.
