-- Intern assignments, submissions and check-ins on the existing HR intern tables.

CREATE TABLE IF NOT EXISTS "intern_assignments" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "intern_id" UUID NOT NULL REFERENCES "interns"("id") ON DELETE CASCADE,
  "title" VARCHAR(200) NOT NULL,
  "description" VARCHAR(4000) NOT NULL,
  "due_at" TIMESTAMPTZ(6),
  "status" VARCHAR(20) NOT NULL DEFAULT 'assigned',
  "created_by" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "intern_assignments_intern_idx" ON "intern_assignments" ("organization_id", "intern_id", "status");

CREATE TABLE IF NOT EXISTS "intern_submissions" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "assignment_id" UUID NOT NULL REFERENCES "intern_assignments"("id") ON DELETE CASCADE,
  "intern_id" UUID NOT NULL REFERENCES "interns"("id") ON DELETE CASCADE,
  "body" VARCHAR(8000) NOT NULL,
  "feedback" VARCHAR(2000),
  "score" INTEGER,
  "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "intern_submissions_assignment_idx" ON "intern_submissions" ("organization_id", "assignment_id");

CREATE TABLE IF NOT EXISTS "intern_check_ins" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "intern_id" UUID NOT NULL REFERENCES "interns"("id") ON DELETE CASCADE,
  "note" VARCHAR(1000) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "intern_check_ins_intern_idx" ON "intern_check_ins" ("organization_id", "intern_id", "created_at");

DO $$
DECLARE tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['intern_assignments', 'intern_submissions', 'intern_check_ins']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE tablename = tenant_table AND policyname = tenant_table || '_tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING ('
        || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
        || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
        || ') WITH CHECK ('
        || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
        || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'')',
        tenant_table || '_tenant_isolation', tenant_table);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE tablename = tenant_table AND policyname = tenant_table || '_bypass_guard'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I AS RESTRICTIVE USING ('
        || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
        || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER'')'
        || ') WITH CHECK ('
        || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
        || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER''))',
        tenant_table || '_bypass_guard', tenant_table);
    END IF;
  END LOOP;
END;
$$;
