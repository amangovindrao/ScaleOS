-- Connected mailboxes and cached messages. Additive only.

CREATE TABLE "mail_accounts" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" VARCHAR(40) NOT NULL,
  "email" VARCHAR(320) NOT NULL,
  "display_name" VARCHAR(160),
  "imap_host" VARCHAR(200) NOT NULL,
  "imap_port" INTEGER NOT NULL,
  "smtp_host" VARCHAR(200) NOT NULL,
  "smtp_port" INTEGER NOT NULL,
  "username" VARCHAR(320) NOT NULL,
  "secret_encrypted" TEXT NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'connected',
  "last_sync_at" TIMESTAMPTZ(6),
  "last_error" VARCHAR(400),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "user_id", "email")
);
CREATE INDEX "mail_accounts_owner_idx" ON "mail_accounts" ("organization_id", "user_id");

CREATE TABLE "mail_messages" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "account_id" UUID NOT NULL REFERENCES "mail_accounts"("id") ON DELETE CASCADE,
  "uid" INTEGER NOT NULL,
  "folder" VARCHAR(80) NOT NULL DEFAULT 'INBOX',
  "from_address" VARCHAR(320) NOT NULL,
  "to_address" VARCHAR(1000) NOT NULL,
  "subject" VARCHAR(500) NOT NULL,
  "snippet" VARCHAR(400) NOT NULL,
  "body_text" TEXT NOT NULL,
  "seen" BOOLEAN NOT NULL DEFAULT false,
  "received_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("account_id", "folder", "uid")
);
CREATE INDEX "mail_messages_owner_idx" ON "mail_messages" ("organization_id", "user_id", "received_at");

DO $$
DECLARE tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['mail_accounts', 'mail_messages']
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
