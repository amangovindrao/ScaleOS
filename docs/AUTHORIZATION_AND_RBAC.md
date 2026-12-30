# Authorization & RBAC

Decision record: `docs/DECISIONS/ADR-004-authorization-rbac.md`.
Code source of truth: `packages/permissions` (`catalog.ts`, `role-templates.ts`, `evaluator.ts`). Database: `permissions`, `roles`, `role_permissions`, `user_role_assignments`.

## 1. Model

```
User ──< user_role_assignments >── Role ──< role_permissions >── Permission
             │ scope_type (organization | department | team | self), scope_id, expires_at
             └── organization_id (NULL = platform scope)
```

- **Permission** = stable key `<domain>.<resource>.<action>` (e.g., `finance.invoices.approve`). Defined in code, synced to `permissions` table by seed. Immutable catalog — additions are code changes.
- **Roles** = named bundles of permissions. Two scopes:
  - `organization` — owned by one organization (`roles.organization_id NOT NULL`), created from built-in templates when the organization is created, plus custom roles.
  - `platform` — ScaleOs staff roles (`roles.organization_id IS NULL`), seeded once.
- **Role assignment** = grant of a role to a user. `scope_type`: `organization` (default), `department`, `team` (resource filters applied by domain modules), or `self` (implicit for own records). `expires_at` optional. Deny-by-default: no assignment → no permissions.
- **Resource scoping** is separate from permissions: e.g., `client_collaborator` holds `delivery.projects.read`, and the portal/project service restricts rows to the client's linked projects. `employee` holds `delivery.projects.read` restricted to project membership and `delivery.time.read` restricted to own entries.
- **Platform roles never appear in tenant role lists or JWT/permission sets** — platform endpoints use a separate guard that verifies a platform-scope assignment.

## 2. Permission catalog (summary)

Exact keys are generated in `packages/permissions/src/catalog.ts`; grouped below.

| Domain | Resources and actions |
| --- | --- |
| `crm` | `leads` {read, create, update, delete, export}; `companies` {read, create, update, delete}; `contacts` {read, create, update, delete, export}; `deals` {read, create, update, delete, export, manage}; `quotations` {read, create, update, delete, approve}; `activities` {read, create, update, delete}; `meetings` {read, create, update, delete} |
| `delivery` | `projects` {read, create, update, delete}; `tasks` {read, create, update, delete}; `time` {read, create, update, delete, approve}; `onboarding` {read, create, update, delete}; `files` {read, create, update, delete}; `approvals` {read, create, approve} |
| `portal` | `portal.access` |
| `marketing` | `campaigns` {read, create, update, delete}; `content` {read, create, update, delete, approve}; `social` {read, create, update, delete}; `email` {read, create, update, delete}; `landing_pages` {read, create, update, delete} |
| `hr` | `employees` {read, create, update, delete}; `employees.compensation` {read}; `attendance` {read, create, update, approve}; `leave` {read, create, update, approve}; `recruitment` {read, create, update, delete} |
| `finance` | `invoices` {read, create, update, delete, approve, export}; `payments` {read, create, update}; `expenses` {read, create, update, delete, approve}; `budgets` {read, create, update, delete} |
| `comm` | `inbox` {read, create}; `notifications` {read}; `calendar` {read, create, update, delete}; `knowledge` {read, create, update, delete} |
| `analytics` | `reports` {read, create, update, delete, export} |
| `automation` | `workflows` {read, create, update, delete} |
| `integrations` | `connections` {read, create, update, delete} |
| `documents` | `documents` {read, create, update, delete} |
| `billing` (org scope) | `billing.subscription` {read, manage} |
| `platform` (org scope) | `platform.organization` {read, manage}; `platform.members` {read, create, update, delete}; `platform.roles` {read, manage}; `platform.audit` {read, export}; `platform.security` {read, manage} |
| `ai` | `ai.assistant` {use}; `ai.voice` {use}; `ai.settings` {manage} |
| `platform` (platform scope) | `platform.tenants` {read, manage}; `platform.plans` {read, manage}; `platform.support.access`; `platform.tenant_audit.read`; `platform.system.manage` |

Naming notes: `*.manage` covers configuration of that resource; `*.approve` gates approval decisions; `*.export` gates bulk data export.

## 3. Built-in role templates

Templates are arrays of permission patterns (`domain.*`, `*.read`, exact keys) with `!` exclusions, expanded at organization creation and seeding. Full definitions: `packages/permissions/src/role-templates.ts`.

### Organization roles (9)

| Key | Display name | Typical holder | Grants (summary) |
| --- | --- | --- | --- |
| `org_owner` | Organization Owner | Agency founder | All organization-scope permissions (`*`) |
| `agency_admin` | Agency Administrator | Operations/admin lead | All organization-scope permissions except `billing.subscription.manage` |
| `operations_manager` | Operations Manager | Ops lead | Read across domains except sensitive (`hr.employees.compensation.read`, audit, security, billing); manage `crm.*`, `delivery.*`, `marketing.*`, `automation.*`, `comm.*`, `analytics.*`, `documents.*`, `integrations.*`, `ai.*` |
| `sales_manager` | Sales & CRM Manager | Sales lead | `crm.*`, `documents.*`, `comm.*`, `ai.assistant.use`, `ai.voice.use`; read `delivery.projects`, `delivery.approvals`, `finance.invoices`, `finance.payments`, `marketing.campaigns`, `marketing.content`, `analytics.reports`, `platform.members`, `platform.organization`, `integrations.connections`; export `analytics.reports` |
| `account_manager` | Account & Client Manager | Client-facing lead | Manage `crm.companies`, `crm.contacts`, `crm.quotations` (no approve), `crm.activities`, `crm.meetings`, `delivery.onboarding`, `delivery.files`, `comm.knowledge`, `comm.calendar`, `marketing.content` (no approve/delete); create/update `crm.leads`, `crm.deals`, `delivery.tasks`, `delivery.approvals`; read `crm.quotations` approve is withheld; read `delivery.projects`, `delivery.approvals`, `finance.invoices`, `analytics.reports`, `marketing.campaigns`, `platform.members`, `platform.organization`, `integrations.connections`, `comm.inbox`, `comm.notifications`, `documents`; `portal.access`; `ai.assistant.use`, `ai.voice.use` |
| `project_manager` | Project Manager | Delivery lead | Manage `delivery.projects`, `delivery.tasks`, `delivery.onboarding`, `delivery.files`, `comm.calendar`, `comm.knowledge`; `delivery.time` read/update/approve; `delivery.approvals` read/create/approve; `crm.meetings.*`, `crm.activities.*`, `crm.companies.read`, `crm.contacts.read`, `crm.deals.read`; `comm.inbox` read/create, `comm.notifications.read`; read `analytics.reports`, `finance.budgets`, `marketing.campaigns`, `marketing.content`, `platform.members`, `platform.organization`; `documents` read/create; `ai.assistant.use`, `ai.voice.use` |
| `employee` | Team Member | Delivery/marketing staff | Project-member-scoped: `delivery.projects.read`, `delivery.tasks` read/create/update, `delivery.time` read/create/update, `delivery.files` read/create, `delivery.approvals` read/create; `crm.activities` read/create/update/delete (own), `crm.meetings.read`; `comm.inbox` read/create, `comm.calendar.*`, `comm.notifications.read`, `comm.knowledge` read/create/update; `marketing.content` read/create/update; `finance.expenses` read/create/update (own); `hr.attendance` read/create/update (own), `hr.leave` read/create (own), `hr.employees.read` (directory); `platform.members.read`, `platform.organization.read`; `ai.assistant.use`, `ai.voice.use` |
| `finance_hr_admin` | HR & Finance Administrator | Finance/HR lead | `finance.*`, `hr.*` (includes compensation), `documents.*`, `comm.*`; `delivery.time` read/approve, `delivery.projects.read`, `delivery.files.read`, `delivery.approvals` read/create/approve; `crm.companies.read`, `crm.contacts` read/export; `analytics.reports` read/export; `automation.workflows` read/create/update; `marketing.campaigns.read`; `platform.members.*`, `platform.roles.read`, `platform.organization.read`, `platform.audit` read/export, `platform.security.manage`, `billing.subscription.read`, `integrations.connections.read`; `ai.assistant.use`, `ai.voice.use` |
| `client_collaborator` | Client / External Collaborator | Client contact (`member_type = client`) | `portal.access`, `delivery.projects.read`, `delivery.tasks.read`, `delivery.files.read`, `delivery.approvals` read/approve, `finance.invoices.read`, `crm.meetings.read`, `comm.notifications.read` — all additionally constrained to records linked to the client's company/projects |

### Platform roles (3) — platform scope only

| Key | Display name | Grants |
| --- | --- | --- |
| `platform_super_admin` | Platform Super Admin | All platform-scope permissions |
| `platform_support_admin` | Platform Support / Operations | `platform.tenants.read`, `platform.support.access`, `platform.tenant_audit.read`, `platform.plans.read` |
| `platform_billing_admin` | Platform Billing / Subscription Manager | `platform.tenants.read`, `platform.plans` read/manage, `platform.tenant_audit.read` |

Notes:
- `agency_admin` cannot change the plan (owner only). `org_owner` cannot be removed while it is the last owner (M36 guard).
- Organizations receive clones of the nine organization roles when created; a template update does not silently change existing org roles (migration script or explicit "reset role to default" action).
- Adding a permission to the catalog requires it to appear in at least one role template or be explicitly marked `unassignedByDefault: true` — enforced by a unit test in `packages/permissions`.

## 4. Evaluation

```ts
import { can, requirePermission } from '@scaleos/permissions';

if (!can(principal, 'finance.invoices.approve')) throw new ForbiddenError();
```

- **API guard:** `@RequirePermission('crm.deals.read')` on controllers/handlers; the guard checks the request's `TenantContext.permissions` (computed on login/role load: union of permissions of active role assignments in the organization; cached per request). Roles are loaded with direct SQL through `withTenant`.
- **Platform guard:** `@RequirePlatformPermission('platform.tenants.manage')` checks platform-scope assignments only.
- **Service layer:** sensitive rules also call `requirePermission` in services so non-HTTP callers (jobs, AI tools, workflow actions) cannot bypass.
- **AI tools:** each tool declares `permission`; orchestrator calls `can()` before `execute()`; write/destructive tools additionally need user confirmation.
- **UI:** `GET /auth/me` returns the caller's permission keys; the web UI hides/disabled actions it cannot perform — but the server is always authoritative.
- **Client/employee resource scoping:** guard passes, service applies scope filter (portal client link, project membership, `user_id = ctx.userId`).
- **Deny by default:** endpoints without `@Public()` or a permission decorator fail a startup/lint check (P1 test that reflects over routes).

## 5. Role changes & caching

- Role/permission changes emit `platform.role.changed`; API resolves permissions per request (or caches for ≤ 60 s with invalidation via Redis pub/sub when available). Revocation must take effect no later than the cache TTL; membership suspension always checked live.
- All role/membership mutations are audited (`platform.role.changed`, `platform.member.role_assigned`, …).

## 6. Scoped assignments (department/team)

- `user_role_assignments(scope_type='department'|'team', scope_id)` grant a role's permissions only within that scope. Domain modules that support scope filtering (projects by team, tasks by department, budgets by department) interpret the scope; until then organization-scope assignments are the default. The evaluator exposes both `permissions` (org-wide keys) and `scopedPermissions` for future use.

## 7. Tests (in repo now)

`packages/permissions/src/__tests__/`:
- catalog key format/uniqueness, every permission assigned or explicitly optional;
- template expansion (patterns, exclusions, wildcard `*.read`), owner gets all org permissions, no org role receives platform-only permissions, no platform role receives org permissions;
- `can()` evaluation, expired assignment ignored, suspended principal denied;
- client role does not have internal admin permissions; employee does not have finance approve.

API-level RBAC tests are required in P1 (`403` for each role against a permission matrix sample).

## 8. Prompt 1 implementation status

- **Guard**: global `AuthGuard` (`apps/api/src/auth/auth.guard.ts`) validates the session cookie on every request, loads the user, the active organization membership (`x-organization-id` header or session `active_organization_id`, always re-validated against membership) and computes effective permissions from `user_role_assignments → roles → role_permissions` plus the `@scaleos/permissions` catalog. Deny by default: routes need `@Public()` or `@OrganizationOptional()` or an organization context; `@RequirePermissions('a.b')` checks every listed key (all required).
- **Platform layer**: `isPlatformAdmin` and `platformPermissions` are computed only from platform-scope assignments (`roles.organization_id IS NULL`). Platform endpoints (`/api/v1/platform/*`) require platform-scope permissions and are never satisfied by organization roles. Platform Super Admin is created only by `pnpm platform:bootstrap` (see `docs/DEPLOYMENT_GUIDE.md`), never through public registration.
- **Role administration API**: `GET /roles`, `GET /roles/permissions`, `POST /roles`, `PATCH /roles/:id`, `DELETE /roles/:id`. System roles (seeded templates) are protected against edit/delete; a role in use cannot be deleted. A caller can only assign permissions they themselves hold (privilege-escalation guard).
- **Members**: `GET/PATCH/DELETE /organizations/current/members[/:id]` (role change, department/team assignment, suspend/reactivate, remove). The last active organization owner cannot be removed, demoted or suspended; a user cannot grant a role with permissions they do not hold.
- **Frontend**: `/auth/me` returns `permissions`, `roleKeys`, `platformPermissions`; the sidebar, buttons and pages only render actions the user can perform. The server remains authoritative.
- **Department/team-level permissions**: assignments support `scope_type = department | team` in the schema; enforcement of scoped assignments inside domain modules is not yet implemented (organization-wide permissions are effective).
- **Tests**: `apps/api/test/platform-core.e2e.test.ts` covers role assignment, permission enforcement (403), privilege-escalation prevention, last-owner protection and direct API authorization (requires a migrated + seeded database and `TEST_DATABASE_URL` or `DATABASE_URL`).
