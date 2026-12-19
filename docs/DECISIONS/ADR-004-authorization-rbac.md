# ADR-004: Authorization — permission catalog in code, roles and scoped assignments in the database

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Nine persona roles and future custom roles must map to fine-grained capabilities across 38 modules. Access may differ by department/team, external client collaborators must be tightly scoped, platform staff are separate from tenants, and the AI assistant must enforce exactly the same rules as the REST API. Avoid hardcoded role checks like `if (role === 'admin')` scattered across code.

## Options

| Option | Granularity & flexibility | Consistency with AI tools/UI | Complexity |
| --- | --- | --- | --- |
| **A. Permission catalog in code + DB roles/role_permissions + scoped user_role_assignments; deny by default** | Fine (`domain.resource.action`), custom roles per org, scoped grants | One evaluator used by API guards, UI hints and AI tools | Moderate |
| B. Static role enum checks | Coarse, rigid; custom roles impossible | UI and AI duplicate checks | Low initially, high later |
| C. External policy engine (OPA/Cedar) | Very flexible, policy-as-code service | Another moving part to operate | High ops + latency |
| D. PostgreSQL RLS only | Row isolation only, not action-level | Not usable in UI/AI | Wrong tool alone |

## Decision

Choose **A**:

1. **Permission catalog is code** (`packages/permissions`): keys `<domain>.<resource>.<action>`, immutable list; the database `permissions` table is synced from it by seed/startup migration and never edited ad hoc.
2. **Roles** are rows (`roles.scope = platform | organization`). Built-in templates (9 organisation roles + 3 platform roles) are seeded; when an organization is created, its built-in roles are cloned from templates into organization-owned rows so each org can later customize. Custom roles are org-owned.
3. **Role → permission mappings** in `role_permissions`. **User → role** via `user_role_assignments`, with optional scope (`organization`, `department`, `team`, `self`) and expiry.
4. **Evaluation:** `can(principal, permission)` is deny-by-default; `principal.permissions` is the union of active role assignments relevant to the organization context; domain modules may additionally apply resource-level scoping (client portal, project membership, self-only endpoints).
5. **Guardrails:** NestJS guards use `@RequirePermission('...')`; every endpoint declares permissions explicitly (or `@Public()`); code review rejects endpoints without one. AI tools declare the same permission keys and are evaluated by the same function before invoking services.
6. **Caching:** per-request resolution (or very short TTL cache invalidated by `platform.role.changed` events) — correctness before micro-optimisation.

## Consequences

- No scattered role string checks; renaming a role does not break code.
- Permission additions are code changes (catalog + seed sync) and are documented; one test asserts every catalog permission is granted to at least one built-in role (except intentionally unassigned ones) and referenced in docs.
- Custom roles and scoped assignments work without schema changes.
- Slightly more joins per request for permission resolution — cached per request.
