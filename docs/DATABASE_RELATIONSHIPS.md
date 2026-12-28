# Database Relationships (Foundational Model)

Companion to `docs/DATABASE_ARCHITECTURE.md`. All foreign keys shown; `organization_id` is present on every tenant table (omitted from ER arrows for readability where obvious).

## 1. Identity, tenancy & RBAC

```mermaid
erDiagram
    USERS ||--o| USER_PROFILES : has
    USERS ||--o{ SESSIONS : owns
    USERS ||--o{ AUTH_TOKENS : owns
    USERS ||--o{ USER_AUTH_ACCOUNTS : links
    USERS ||--o{ ORGANIZATION_MEMBERSHIPS : joins
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERSHIPS : includes
    ORGANIZATIONS ||--|| ORGANIZATION_SETTINGS : has
    ORGANIZATIONS ||--o{ ORGANIZATION_INVITATIONS : sends
    USERS ||--o{ ORGANIZATION_INVITATIONS : invited_by
    ORGANIZATIONS ||--o{ DEPARTMENTS : owns
    DEPARTMENTS ||--o{ DEPARTMENTS : parent_of
    DEPARTMENTS ||--o{ TEAMS : contains
    TEAMS ||--o{ TEAM_MEMBERS : has
    USERS ||--o{ TEAM_MEMBERS : belongs
    ORGANIZATIONS ||--o{ ROLES : defines
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : granted_in
    ROLES ||--o{ USER_ROLE_ASSIGNMENTS : assigned_via
    USERS ||--o{ USER_ROLE_ASSIGNMENTS : receives
    ORGANIZATIONS ||--o{ USER_ROLE_ASSIGNMENTS : scopes
```

Key rules:
- `users` is global; every tenant association goes through `organization_memberships`, `team_members` or `user_role_assignments`.
- `roles.organization_id IS NULL` **iff** `roles.scope = 'platform'` (check constraint); platform roles contain only platform-scope permissions.
- `user_role_assignments.organization_id IS NULL` iff the role is a platform role; organization roles require the assignment organization to equal the role organization (enforced in service + check that both are non-null together).
- Deleting an organization is restricted (`ON DELETE RESTRICT`); archival is soft delete.

## 2. Platform, billing, audit, notifications, files, jobs, AI

```mermaid
erDiagram
    PLANS ||--o{ PLAN_FEATURES : includes
    FEATURES ||--o{ PLAN_FEATURES : in_plan
    PLANS ||--o{ ORGANIZATION_SUBSCRIPTIONS : subscribed_as
    ORGANIZATIONS ||--o{ ORGANIZATION_SUBSCRIPTIONS : has
    ORGANIZATIONS ||--o{ ORGANIZATION_FEATURE_ENTITLEMENTS : entitled
    FEATURES ||--o{ ORGANIZATION_FEATURE_ENTITLEMENTS : grants
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
    USERS ||--o{ AUDIT_EVENTS : actor
    ORGANIZATIONS ||--o{ NOTIFICATIONS : produces
    USERS ||--o{ NOTIFICATIONS : receives
    ORGANIZATIONS ||--o{ FILES : stores
    USERS ||--o{ FILES : uploads
    ORGANIZATIONS ||--o{ INTEGRATION_CONNECTIONS : connects
    INTEGRATION_CONNECTIONS ||--o{ INTEGRATION_SYNC_RUNS : runs
    ORGANIZATIONS ||--o{ BACKGROUND_JOBS : schedules
    ORGANIZATIONS ||--o{ OUTBOX_EVENTS : emits
    OUTBOX_EVENTS ||--o| PROCESSED_EVENTS : deduped_by_event_id
    ORGANIZATIONS ||--o{ IDEMPOTENCY_KEYS : stores
    ORGANIZATIONS ||--o{ AI_SESSIONS : hosts
    USERS ||--o{ AI_SESSIONS : starts
    AI_SESSIONS ||--o{ AI_MESSAGES : contains
    AI_SESSIONS ||--o{ AI_TOOL_EXECUTIONS : invokes
    USERS ||--o{ AI_TOOL_EXECUTIONS : acts_as
```

Notes:
- `audit_events.organization_id` is nullable (platform-level rows); `actor_user_id` nullable for system/integration actors.
- `background_jobs.organization_id` and `outbox_events.organization_id` nullable for platform maintenance rows.
- `notifications.recipient_user_id` → `users.id`; notifications always belong to one organization.
- `files.uploaded_by` → `users.id` nullable (system-generated files).
- `ai_messages.audio_file_id` is a logical reference to `files.id` (no DB FK — cross-module logical references follow the same pattern: store `*_id` uuid columns without FK across module boundaries, validated in services). Within the foundation these columns have FK only where the relationship is purely foundational.

## 3. Reference rules for future business tables

| Relationship | Rule |
| --- | --- |
| Tenant-owned entity → Organization | `organization_id` FK `ON DELETE RESTRICT`, indexed first in composite indexes |
| Foundation user reference (`created_by`, `assigned_to`) | FK to `users(id)` `ON DELETE SET NULL` or `RESTRICT` (choose by whether the record must keep an actor); never cascade delete user data |
| Cross-module entity reference (e.g., task → project) | Real FK allowed when both tables are in the same module/database; for cross-module logical references store uuid + `entity_type` and validate in service (module boundary rule) |
| Polymorphic links (attachments, activities, approvals) | `entity_type` text + `entity_id` uuid with composite index `(organization_id, entity_type, entity_id)`; no DB FK |
| Soft delete | Child rows remain; queries filter `deleted_at IS NULL`; unique constraints are partial on active rows |
| Financial records | Never hard delete; use void/reversal rows; invoices immutable after issue (credit notes) |
| Audit/outbox/AI messages | Append-only; no soft delete; retention purge via platform job |

## 4. Cascade summary (foundation)

| Parent → Child | On delete |
| --- | --- |
| `role_permissions.role_id → roles.id` | CASCADE (joins only; permission rows unaffected) |
| `plan_features.plan_id → plans.id` | CASCADE |
| `plan_features.feature_id → features.id` | RESTRICT |
| `team_members.team_id → teams.id` | CASCADE |
| `team_members.user_id → users.id` | CASCADE |
| `organization_settings.organization_id → organizations.id` | CASCADE |
| All other tenant FKs | RESTRICT |

Hard deletes of organizations/users are not exposed in the API; lifecycle is status-based (`suspended`, `deactivated`, `archived`) plus a platform-approved erasure job.

## Prompt 1 relationships added

```
Organization 1 ──< OrganizationMembership >── 1 User
Organization 1 ──< OrganizationInvitation (invited_role_id, department_id, team_id?)
Organization 1 ──< Department 1 ──< Team
Department 1 ──< DepartmentMember >── 1 OrganizationMembership
Team       1 ──< TeamMember       >── 1 OrganizationMembership
Organization 1 ──< OrganizationSettings (1:1)
Organization 1 ──< Subscription >── 1 Plan ──< PlanFeature >── 1 Feature
Organization 1 ──< IntegrationConnection (provider, status, credentials_ref)
User 1 ──< UserProfile (1:1, avatar)
User 1 ──< Session >── 0..1 Organization (active organization)
User 1 ──< AuthToken (password_reset, invitation acceptance)
User 1 ──< UserRoleAssignment >── 1 Role (organization scope or platform scope)
Role 1 ──< RolePermission >── 1 Permission
AuditEvent ── actor User?, organization Organization?
```

A user appears once in `users`; every department/team membership references `organization_memberships`, never a duplicated profile. Departments and teams are archived via `status`/`deleted_at` (soft delete) and are never shared across organizations.
