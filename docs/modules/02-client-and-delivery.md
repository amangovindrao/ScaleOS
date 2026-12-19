# Module Specifications — Client & Delivery

Domain codes: `delivery`, `portal`. Delivery phase: **P2** (all modules).

---

### M07 — Client Portal (`portal.access`)

- **Purpose:** Give external client collaborators a scoped view of their own work: projects, approvals, files, invoices, meeting requests.
- **Target users:** Client contacts invited as organization members with `member_type = client` and a client-linking record.
- **Core features:** Separate portal navigation and layout, invitation and login, access strictly limited to records linked to the client's `client_company_id` / project membership (resource-level scoping on top of permissions), comments, approvals, file downloads (signed URLs), invoice view (read-only).
- **Data owned (logical):** `portal_client_access` (links user → company/project), `portal_comments`.
- **Data consumed:** projects/tasks (M09, M10), files (M12), approvals (M13), invoices (M23), meetings (M06).
- **API boundary:** `/api/v1/portal/*` (dedicated prefix, always applies client-scope filter).
- **Permissions:** `portal.access`, plus resource read permissions granted to the `client_collaborator` role and always intersected with client scope.
- **Events published:** `portal.comment.created` (v1).
- **Events consumed:** `delivery.approval.requested`, `finance.invoice.issued` (portal notifications).
- **Dependencies:** M36 (memberships/invitations), M09, M12, M13, M23, M28.
- **Failure cases:** a client user with an internal permission accidentally granted → portal scope filter still restricts to linked client records and internal routes reject `member_type = client`; revoked access → sessions/portal tokens invalid immediately; guessed IDs → 404 (not 403) to avoid existence leaks.
- **Testing requirements:** dedicated cross-tenant and cross-client isolation suite (client A cannot read client B in same org); permission intersection tests; signed URL expiry.

---

### M08 — Client Onboarding (`delivery.onboarding`)

- **Purpose:** Standardise handover from sales to delivery with reusable checklists and intake.
- **Target users:** Account managers, project managers, clients (intake forms).
- **Core features:** Onboarding templates (stages, tasks, required documents, form fields), instantiate on deal won or manually, client intake form, progress tracking, blocker flags, automatic project creation option.
- **Data owned (logical):** `onboarding_templates`, `onboarding_template_items`, `onboarding_runs`, `onboarding_run_items`, `intake_submissions`.
- **Data consumed:** deals (M03), projects (M09), files (M12), contacts (M02).
- **API boundary:** `/api/v1/onboarding/templates`, `/api/v1/onboarding/runs`, public-token `POST /api/v1/onboarding/intake/:token`.
- **Permissions:** `delivery.onboarding.{read,create,update,delete}` (`delivery.onboarding.manage_templates` folded into create/update as documented).
- **Events published:** `delivery.onboarding.started`, `delivery.onboarding.completed` (v1).
- **Events consumed:** `crm.deal.won` (start onboarding if org setting enabled).
- **Dependencies:** M03, M09, M10, M12, M17 (email), M28.
- **Failure cases:** template edited after run started → runs snapshot items; intake token reused/expired → 410/404; duplicate auto-start on redelivered event → idempotent by `(deal_id, template_id)`.
- **Testing requirements:** idempotent event handler, token expiry, snapshot immutability, RLS.

---

### M09 — Project Management (`delivery.projects`)

- **Purpose:** Plan and track client delivery projects.
- **Target users:** Project managers, account managers, team members, clients (portal).
- **Core features:** Projects with status, health (on-track/at-risk/off-track), budget hours/amount, start/end dates, owner, team members, client link, milestones, kanban/list/calendar views, templates, archive, activity feed, progress rollup from tasks.
- **Data owned (logical):** `projects`, `project_members`, `milestones`, `project_templates`.
- **Data consumed:** companies/contacts (M02), users (M36), tasks/time (M10, M11), files (M12), budgets (M26).
- **API boundary:** `/api/v1/projects` CRUD + members/milestones sub-resources.
- **Permissions:** `delivery.projects.{read,create,update,delete}` (global); client-portal users are resource-scoped via `project_members` / client link.
- **Events published:** `delivery.project.created`, `delivery.project.status_changed`, `delivery.project.completed` (v1).
- **Events consumed:** `delivery.onboarding.completed`, `crm.deal.won` (create from template if configured), `finance.invoice.paid` (informational).
- **Dependencies:** M10, M11, M12, M26, M29, M38.
- **Failure cases:** deleting project with time entries/invoices → blocked (soft-delete only with no financial links); member removed mid-work → time entries remain, assignments reassigned explicitly; status rollback audited.
- **Testing requirements:** member scoping (employee sees only projects they belong to unless granted read-all via permission), progress rollup math, RLS.

---

### M10 — Task Management (`delivery.tasks`)

- **Purpose:** Break work into assignable, trackable tasks across projects and personal lists.
- **Target users:** All internal members.
- **Core features:** Task list/board, subtasks, assignees, priorities, due dates, labels, dependencies (blocks/blocked-by), comments, attachments (M12), checklists, recurring tasks, "my tasks" across projects.
- **Data owned (logical):** `tasks`, `task_assignees`, `task_comments`, `task_checklists`, `task_dependencies`, `labels`, `task_labels`.
- **Data consumed:** projects (M09), users (M36).
- **API boundary:** `/api/v1/tasks` CRUD + `/tasks/:id/comments`, `/tasks/:id/assignees`.
- **Permissions:** `delivery.tasks.{read,create,update,delete}` (+ membership scoping for `employee`).
- **Events published:** `delivery.task.created`, `delivery.task.assigned`, `delivery.task.completed` (v1).
- **Events consumed:** `delivery.project.created` (template tasks), `delivery.approval.resolved` (unblock approval-gated task).
- **Dependencies:** M09, M12, M13, M28, M30, M38.
- **Failure cases:** dependency cycle → rejected 422; completing parent with open subtasks → policy (warn/block configurable, default block); deleted project → tasks archived.
- **Testing requirements:** cycle detection, recurrence expansion, permission/membership scope, RLS.

---

### M11 — Time Tracking (`delivery.time`)

- **Purpose:** Record billable and non-billable effort for utilisation and invoicing.
- **Target users:** Team members, project managers, finance.
- **Core features:** Timer (start/stop), manual entries, weekly timesheet, billable flag + rate override, approval workflow, lock after invoiced (via invoice link), utilisation and budget-burn reporting feed.
- **Data owned (logical):** `time_entries`, `timesheets`, `timesheet_approvals`.
- **Data consumed:** projects/tasks (M09, M10), users (M36), invoices (M23 link).
- **API boundary:** `/api/v1/time-entries`, `POST /api/v1/time-entries/timer/start|stop`, `/api/v1/timesheets/:id/submit|approve`.
- **Permissions:** `delivery.time.{read,create,update,delete,approve}` (+ self-scope for own entries).
- **Events published:** `delivery.time.submitted`, `delivery.time.approved` (v1).
- **Events consumed:** `finance.invoice.issued` (marks entries billable→invoiced), `hr.employee.offboarded` (stop timers).
- **Dependencies:** M09, M10, M23, M26, M29.
- **Failure cases:** running timer duplicated on retry → one running timer per user enforced by partial unique index; overlapping entries allowed but flagged (configurable); editing approved entry → requires reopen (audited).
- **Testing requirements:** one-running-timer constraint, duration math across midnight/timezones, billing amount rounding, approval permissions, RLS.

---

### M12 — File & Asset Management (`delivery.files`)

- **Purpose:** Tenant-scoped file storage for attachments, client assets, generated documents and audio.
- **Target users:** All members via other modules.
- **Core features:** Presigned upload flow, virus/type/size validation (async inspection job), polymorphic attachment links (`entity_type`, `entity_id`), folders/tags optional, versioning optional, signed download URLs, soft-delete with storage lifecycle cleanup job, quota per organization (entitlements).
- **Data owned (logical):** `files`, `file_links`, `file_versions`.
- **Data consumed:** none (infrastructure module).
- **API boundary:** `/api/v1/files` (init upload, complete, list, get signed URL, delete).
- **Permissions:** `delivery.files.{read,create,update,delete}` (+ entity-level access checks by owning module).
- **Events published:** `delivery.file.uploaded`, `delivery.file.deleted` (v1).
- **Events consumed:** module events carrying file ids are not needed; owning modules call the file service.
- **Dependencies:** storage adapter (ADR-011), M28, M36 (quotas from M35 entitlements).
- **Failure cases:** upload interrupted → file stays `pending`, cleanup job expires; storage put succeeds but DB commit fails → orphan cleanup; checksum mismatch; download by other tenant → 404 via RLS + signed URL bound to org.
- **Testing requirements:** storage adapter contract tests (local driver), magic-byte validation, size limits, cross-tenant signed URL rejection, cleanup job.

---

### M13 — Approval & Feedback Management (`delivery.approvals`)

- **Purpose:** Generic internal and client approval requests with feedback and audit trail.
- **Target users:** Managers/owners (approvers), team members (requesters), clients (portal approvers).
- **Core features:** Request with typed subject (`quotation`, `expense`, `leave`, `deliverable`, `content`, generic), approver rules (specific user, role-permission `*.approve`, amount threshold), approve/reject with comment, requested changes, delegation, expiry, reminders, full timeline.
- **Data owned (logical):** `approval_requests`, `approval_steps`, `approval_decisions`, `feedback_comments`.
- **Data consumed:** users/roles (M36), entities by polymorphic reference.
- **API boundary:** `/api/v1/approvals` + `POST /approvals/:id/decide`.
- **Permissions:** `delivery.approvals.{read,create}` plus domain-specific `*.approve` permissions (e.g., `finance.expenses.approve`).
- **Events published:** `delivery.approval.requested`, `delivery.approval.resolved` (v1).
- **Events consumed:** none required.
- **Dependencies:** M36, M28, M30, M38 (confirmation flows reuse the pattern), M07 (client responses).
- **Failure cases:** double decision (concurrency) → unique decision per step, second returns 409; approver loses permission mid-flow → re-evaluate at decision time; requester self-approval when prohibited → 403.
- **Testing requirements:** threshold rules, permission-based approver resolution, concurrency (two decisions), separation-of-duties, RLS.
