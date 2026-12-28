-- ScaleOn OS — Phase 3: project management, task engine, team collaboration,
-- time tracking and workflow automation.
-- DDL matches database/schema/projects.prisma; tenant hardening appended below.

CREATE TYPE project_status AS ENUM (
    'planning',
    'not_started',
    'active',
    'on_hold',
    'at_risk',
    'completed',
    'cancelled',
    'archived'
);

CREATE TYPE project_priority AS ENUM (
    'low',
    'medium',
    'high',
    'urgent'
);

CREATE TYPE task_status AS ENUM (
    'backlog',
    'todo',
    'in_progress',
    'under_review',
    'changes_requested',
    'blocked',
    'completed',
    'cancelled'
);

CREATE TYPE task_priority AS ENUM (
    'low',
    'medium',
    'high',
    'urgent'
);

CREATE TYPE dependency_type AS ENUM (
    'blocks',
    'related'
);

CREATE TYPE milestone_status AS ENUM (
    'planned',
    'in_progress',
    'completed',
    'delayed',
    'cancelled'
);

CREATE TYPE deliverable_status AS ENUM (
    'draft',
    'submitted',
    'approved',
    'rejected',
    'superseded'
);

CREATE TYPE content_visibility AS ENUM (
    'internal',
    'client_visible',
    'management_private'
);

CREATE TYPE review_decision AS ENUM (
    'pending',
    'approved',
    'changes_requested',
    'rejected'
);

CREATE TYPE time_entry_status AS ENUM (
    'draft',
    'submitted',
    'approved',
    'rejected'
);

CREATE TYPE task_follow_up_status AS ENUM (
    'pending',
    'completed',
    'cancelled'
);

CREATE TYPE follow_up_recurrence AS ENUM (
    'none',
    'daily',
    'weekly',
    'biweekly',
    'monthly'
);

CREATE TYPE template_item_kind AS ENUM (
    'task',
    'milestone',
    'deliverable'
);

CREATE TYPE workflow_run_status AS ENUM (
    'pending',
    'success',
    'failed',
    'skipped'
);

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

CREATE TABLE "project_status_configs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "color" VARCHAR(20) NOT NULL DEFAULT '#64748b',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_terminal" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_status_configs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_status_configs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "color" VARCHAR(20) NOT NULL DEFAULT '#64748b',
    "category" VARCHAR(20) NOT NULL DEFAULT 'todo',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_status_configs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "color" VARCHAR(20) NOT NULL DEFAULT '#6366f1',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "project_type" VARCHAR(60) NOT NULL DEFAULT 'other',
    "category_id" UUID,
    "default_priority" "project_priority" NOT NULL DEFAULT 'medium',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_template_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "parent_id" UUID,
    "kind" "template_item_kind" NOT NULL DEFAULT 'task',
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "offset_days" INTEGER NOT NULL DEFAULT 0,
    "duration_days" INTEGER NOT NULL DEFAULT 1,
    "estimate_minutes" INTEGER,
    "priority" "task_priority",
    "role_key" VARCHAR(60),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_template_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "cover_url" VARCHAR(500),
    "logo_url" VARCHAR(500),
    "client_id" UUID,
    "deal_id" UUID,
    "category_id" UUID,
    "project_type" VARCHAR(60) NOT NULL DEFAULT 'other',
    "status" "project_status" NOT NULL DEFAULT 'planning',
    "status_key" VARCHAR(60),
    "priority" "project_priority" NOT NULL DEFAULT 'medium',
    "manager_user_id" UUID,
    "start_date" DATE,
    "target_end_date" DATE,
    "actual_end_date" DATE,
    "budget_amount" DECIMAL(18,2),
    "budget_currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "estimated_hours" DECIMAL(10,2),
    "scope" TEXT,
    "deliverables_summary" TEXT,
    "resource_notes" TEXT,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "internal_notes" TEXT,
    "created_by" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_members" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" VARCHAR(30) NOT NULL DEFAULT 'member',
    "added_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_milestones" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "due_date" DATE,
    "status" "milestone_status" NOT NULL DEFAULT 'planned',
    "owner_user_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_milestones_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_deliverables" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "milestone_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "status" "deliverable_status" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "file_id" UUID,
    "link_url" VARCHAR(500),
    "is_client_visible" BOOLEAN NOT NULL DEFAULT false,
    "due_date" DATE,
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_deliverables_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "project_updates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" "content_visibility" NOT NULL DEFAULT 'internal',
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_updates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID,
    "client_id" UUID,
    "parent_task_id" UUID,
    "milestone_id" UUID,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "status" "task_status" NOT NULL DEFAULT 'backlog',
    "status_key" VARCHAR(60),
    "priority" "task_priority" NOT NULL DEFAULT 'medium',
    "created_by" UUID,
    "owner_user_id" UUID,
    "assignee_user_id" UUID,
    "reviewer_user_id" UUID,
    "start_date" DATE,
    "due_date" DATE,
    "completed_at" TIMESTAMPTZ(6),
    "estimated_minutes" INTEGER,
    "actual_minutes" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "is_client_visible" BOOLEAN NOT NULL DEFAULT false,
    "blocked_reason" TEXT,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_assignees" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "is_owner" BOOLEAN NOT NULL DEFAULT false,
    "assigned_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_assignees_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_checklist_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "is_completed" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "completed_by" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_checklist_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_dependencies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "depends_on_task_id" UUID NOT NULL,
    "type" "dependency_type" NOT NULL DEFAULT 'blocks',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_dependencies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_follow_ups" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "owner_user_id" UUID,
    "status" "task_follow_up_status" NOT NULL DEFAULT 'pending',
    "recurrence" "follow_up_recurrence" NOT NULL DEFAULT 'none',
    "completed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "task_follow_ups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_comments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "parent_comment_id" UUID,
    "body" TEXT NOT NULL,
    "visibility" "content_visibility" NOT NULL DEFAULT 'internal',
    "mentioned_user_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_reviews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "reviewer_user_id" UUID NOT NULL,
    "decision" "review_decision" NOT NULL DEFAULT 'pending',
    "comments" TEXT,
    "requested_by" UUID,
    "requested_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_activities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "type" VARCHAR(60) NOT NULL,
    "message" TEXT,
    "data" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_activities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "time_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "task_id" UUID,
    "user_id" UUID NOT NULL,
    "description" TEXT,
    "work_date" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "duration_minutes" INTEGER NOT NULL DEFAULT 0,
    "billable" BOOLEAN NOT NULL DEFAULT true,
    "source" VARCHAR(20) NOT NULL DEFAULT 'manual',
    "status" "time_entry_status" NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "time_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_rules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "event_type" VARCHAR(120) NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "action_type" VARCHAR(80) NOT NULL,
    "action_config" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workflow_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "event_type" VARCHAR(120) NOT NULL,
    "event_key" VARCHAR(200) NOT NULL,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" VARCHAR(80) NOT NULL,
    "status" "workflow_run_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "result" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_runs_pkey" PRIMARY KEY ("id")
);

-- ----------------------------------------------------------------------------
-- Indexes
-- ----------------------------------------------------------------------------

CREATE UNIQUE INDEX "project_status_configs_organization_id_key_idx" ON "project_status_configs"("organization_id", "key");
CREATE INDEX "project_status_configs_organization_id_sort_order_idx" ON "project_status_configs"("organization_id", "sort_order");
CREATE UNIQUE INDEX "task_status_configs_organization_id_key_idx" ON "task_status_configs"("organization_id", "key");
CREATE INDEX "task_status_configs_organization_id_sort_order_idx" ON "task_status_configs"("organization_id", "sort_order");
CREATE UNIQUE INDEX "project_categories_organization_id_name_idx" ON "project_categories"("organization_id", "name");
CREATE INDEX "project_categories_organization_id_is_active_idx" ON "project_categories"("organization_id", "is_active");
CREATE UNIQUE INDEX "project_templates_organization_id_name_idx" ON "project_templates"("organization_id", "name");
CREATE INDEX "project_template_items_organization_id_template_id_sort_order_idx" ON "project_template_items"("organization_id", "template_id", "sort_order");
CREATE UNIQUE INDEX "projects_organization_id_code_idx" ON "projects"("organization_id", "code");
CREATE INDEX "projects_organization_id_status_archived_at_idx" ON "projects"("organization_id", "status", "archived_at");
CREATE INDEX "projects_organization_id_manager_user_id_idx" ON "projects"("organization_id", "manager_user_id");
CREATE INDEX "projects_organization_id_client_id_idx" ON "projects"("organization_id", "client_id");
CREATE INDEX "projects_organization_id_target_end_date_idx" ON "projects"("organization_id", "target_end_date");
CREATE INDEX "projects_organization_id_project_type_idx" ON "projects"("organization_id", "project_type");
CREATE UNIQUE INDEX "project_members_project_id_user_id_idx" ON "project_members"("project_id", "user_id");
CREATE INDEX "project_members_organization_id_user_id_idx" ON "project_members"("organization_id", "user_id");
CREATE INDEX "project_milestones_organization_id_project_id_due_date_idx" ON "project_milestones"("organization_id", "project_id", "due_date");
CREATE INDEX "project_deliverables_organization_id_project_id_status_idx" ON "project_deliverables"("organization_id", "project_id", "status");
CREATE INDEX "project_updates_organization_id_project_id_visibility_created_at_idx" ON "project_updates"("organization_id", "project_id", "visibility", "created_at" DESC);
CREATE INDEX "tasks_organization_id_project_id_status_idx" ON "tasks"("organization_id", "project_id", "status");
CREATE INDEX "tasks_organization_id_assignee_user_id_status_due_date_idx" ON "tasks"("organization_id", "assignee_user_id", "status", "due_date");
CREATE INDEX "tasks_organization_id_parent_task_id_idx" ON "tasks"("organization_id", "parent_task_id");
CREATE INDEX "tasks_organization_id_due_date_idx" ON "tasks"("organization_id", "due_date");
CREATE INDEX "tasks_organization_id_status_idx" ON "tasks"("organization_id", "status");
CREATE UNIQUE INDEX "task_assignees_task_id_user_id_idx" ON "task_assignees"("task_id", "user_id");
CREATE INDEX "task_assignees_organization_id_user_id_idx" ON "task_assignees"("organization_id", "user_id");
CREATE INDEX "task_checklist_items_organization_id_task_id_sort_order_idx" ON "task_checklist_items"("organization_id", "task_id", "sort_order");
CREATE UNIQUE INDEX "task_dependencies_task_id_depends_on_task_id_idx" ON "task_dependencies"("task_id", "depends_on_task_id");
CREATE INDEX "task_dependencies_organization_id_depends_on_task_id_idx" ON "task_dependencies"("organization_id", "depends_on_task_id");
CREATE INDEX "task_follow_ups_organization_id_due_at_status_idx" ON "task_follow_ups"("organization_id", "due_at", "status");
CREATE INDEX "task_follow_ups_organization_id_task_id_idx" ON "task_follow_ups"("organization_id", "task_id");
CREATE INDEX "task_comments_organization_id_task_id_created_at_idx" ON "task_comments"("organization_id", "task_id", "created_at");
CREATE INDEX "task_reviews_organization_id_task_id_decision_idx" ON "task_reviews"("organization_id", "task_id", "decision");
CREATE INDEX "task_reviews_organization_id_reviewer_user_id_decision_idx" ON "task_reviews"("organization_id", "reviewer_user_id", "decision");
CREATE INDEX "task_activities_organization_id_task_id_created_at_idx" ON "task_activities"("organization_id", "task_id", "created_at");
CREATE INDEX "time_entries_organization_id_user_id_work_date_idx" ON "time_entries"("organization_id", "user_id", "work_date");
CREATE INDEX "time_entries_organization_id_project_id_status_idx" ON "time_entries"("organization_id", "project_id", "status");
CREATE INDEX "workflow_rules_organization_id_event_type_is_active_idx" ON "workflow_rules"("organization_id", "event_type", "is_active");
CREATE UNIQUE INDEX "workflow_runs_organization_id_rule_id_event_key_idx" ON "workflow_runs"("organization_id", "rule_id", "event_key");
CREATE INDEX "workflow_runs_organization_id_status_scheduled_at_idx" ON "workflow_runs"("organization_id", "status", "scheduled_at");

-- ----------------------------------------------------------------------------
-- Foreign keys
-- ----------------------------------------------------------------------------

ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "project_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "project_template_items" ADD CONSTRAINT "project_template_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_template_items" ADD CONSTRAINT "project_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "project_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_template_items" ADD CONSTRAINT "project_template_items_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "project_template_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "project_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_deliverables" ADD CONSTRAINT "project_deliverables_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_deliverables" ADD CONSTRAINT "project_deliverables_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_deliverables" ADD CONSTRAINT "project_deliverables_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_task_id_fkey" FOREIGN KEY ("parent_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_checklist_items" ADD CONSTRAINT "task_checklist_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_checklist_items" ADD CONSTRAINT "task_checklist_items_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_depends_on_task_id_fkey" FOREIGN KEY ("depends_on_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_follow_ups" ADD CONSTRAINT "task_follow_ups_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_follow_ups" ADD CONSTRAINT "task_follow_ups_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_parent_comment_id_fkey" FOREIGN KEY ("parent_comment_id") REFERENCES "task_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "task_reviews" ADD CONSTRAINT "task_reviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_reviews" ADD CONSTRAINT "task_reviews_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_activities" ADD CONSTRAINT "task_activities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_activities" ADD CONSTRAINT "task_activities_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_rules" ADD CONSTRAINT "workflow_rules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "workflow_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- ScaleOn OS Phase 3 tenant hardening
-- =============================================================================
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'project_status_configs',
    'task_status_configs',
    'project_categories',
    'project_templates',
    'project_template_items',
    'projects',
    'project_members',
    'project_milestones',
    'project_deliverables',
    'project_updates',
    'tasks',
    'task_assignees',
    'task_checklist_items',
    'task_dependencies',
    'task_follow_ups',
    'task_comments',
    'task_reviews',
    'task_activities',
    'time_entries',
    'workflow_rules',
    'workflow_runs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ') WITH CHECK ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ')',
      tenant_table || '_tenant_isolation',
      tenant_table
    );
  END LOOP;
END;
$$;

-- A task can never depend on itself, and a template item can never be its own parent.
ALTER TABLE "task_dependencies"
  ADD CONSTRAINT "task_dependencies_not_self"
  CHECK ("task_id" <> "depends_on_task_id");
ALTER TABLE "project_template_items"
  ADD CONSTRAINT "project_template_items_not_self"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "task_comments"
  ADD CONSTRAINT "task_comments_not_self"
  CHECK ("parent_comment_id" IS NULL OR "parent_comment_id" <> "id");
