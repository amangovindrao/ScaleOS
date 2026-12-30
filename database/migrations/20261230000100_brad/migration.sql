-- Brad, the in-app assistant. Additive only.

CREATE TABLE "brad_keys" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "key_encrypted" TEXT NOT NULL,
  "key_hint" VARCHAR(8) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "user_id")
);

CREATE TABLE "brad_memories" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "content" VARCHAR(500) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "brad_memories_owner_idx" ON "brad_memories" ("organization_id", "user_id", "created_at");

CREATE TABLE "brad_messages" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" VARCHAR(10) NOT NULL CHECK ("role" IN ('user', 'brad')),
  "content" VARCHAR(4000) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "brad_messages_owner_idx" ON "brad_messages" ("organization_id", "user_id", "created_at");

CREATE TABLE "brad_actions" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "tool" VARCHAR(40) NOT NULL,
  "args" JSONB NOT NULL,
  "summary" VARCHAR(500) NOT NULL,
  "status" VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'done', 'declined', 'failed')),
  "result" VARCHAR(1000),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "decided_at" TIMESTAMPTZ(6)
);
CREATE INDEX "brad_actions_owner_idx" ON "brad_actions" ("organization_id", "user_id", "status");

DO $$
DECLARE tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['brad_keys', 'brad_memories', 'brad_messages', 'brad_actions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ') WITH CHECK ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'')',
      tenant_table || '_tenant_isolation', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE USING ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER'')'
      || ') WITH CHECK ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER''))',
      tenant_table || '_bypass_guard', tenant_table);
  END LOOP;
END;
$$;

-- Abilities that reach outside ScaleOs start switched off until the owner turns them on.
INSERT INTO "features" ("id", "key", "name", "description", "category", "default_enabled", "kind", "global_enabled", "updated_at")
VALUES
  (gen_random_uuid(), 'brad.read_page', 'Brad: read a web page', 'Brad reads a public page the user names', 'brad-outside', false, 'flag', false, now()),
  (gen_random_uuid(), 'brad.email_send', 'Brad: send email', 'Brad sends an email after the user confirms', 'brad-outside', false, 'flag', false, now()),
  (gen_random_uuid(), 'brad.wake_word', 'Brad wake word', 'Hands-free listening for "Brad" while the panel is open', 'brad-core', false, 'flag', false, now())
ON CONFLICT ("key") DO NOTHING;
