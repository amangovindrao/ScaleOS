-- Security foundation 5/n: Owner Console (dual_panel_plan_v2.md section 12). Additive only.
-- The console is a separate app and API process with its own database login (member of
-- scaleos_console_ro). These tables are invisible to the app login, and the console login gets
-- column-limited access to account and usage data only, never customer content.

CREATE TABLE "owner_accounts" (
  "id" UUID PRIMARY KEY,
  "email" VARCHAR(320) NOT NULL,
  "display_name" VARCHAR(120) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'locked')),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_login_at" TIMESTAMPTZ(6)
);
-- One owner account, ever (section 12: "The single owner account is created from a server command").
CREATE UNIQUE INDEX "owner_accounts_single_owner" ON "owner_accounts" ((true));

CREATE TABLE "owner_credentials" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID NOT NULL REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "credential_id" TEXT NOT NULL UNIQUE,
  "public_key" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "transports" TEXT[] NOT NULL DEFAULT '{}',
  "device_type" VARCHAR(20),
  "backed_up" BOOLEAN NOT NULL DEFAULT false,
  "label" VARCHAR(80) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_used_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6)
);

CREATE TABLE "owner_enrollment_tokens" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID NOT NULL REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "token_hash" CHAR(64) NOT NULL UNIQUE,
  "purpose" VARCHAR(20) NOT NULL CHECK ("purpose" IN ('initial', 'recovery')),
  "keys_allowed" INTEGER NOT NULL CHECK ("keys_allowed" BETWEEN 1 AND 2),
  "keys_added" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE "owner_challenges" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "purpose" VARCHAR(20) NOT NULL CHECK ("purpose" IN ('register', 'login', 'reverify')),
  "challenge" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE "owner_sessions" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID NOT NULL REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "token_hash" CHAR(64) NOT NULL UNIQUE,
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(400),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "reverified_at" TIMESTAMPTZ(6),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6)
);

CREATE TABLE "owner_recovery_codes" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID NOT NULL REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "code_hash" CHAR(64) NOT NULL UNIQUE,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- Append-only, hash-chained log of every owner action (also exported outside the app; see docs).
CREATE TABLE "owner_audit_events" (
  "seq" BIGSERIAL PRIMARY KEY,
  "id" UUID NOT NULL UNIQUE,
  "owner_id" UUID REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "action" VARCHAR(120) NOT NULL,
  "target_type" VARCHAR(60),
  "target_id" VARCHAR(120),
  "details" JSONB,
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(400),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "prev_hash" CHAR(64) NOT NULL,
  "hash" CHAR(64) NOT NULL UNIQUE
);

CREATE OR REPLACE FUNCTION "prevent_owner_audit_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'owner_audit_events is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "owner_audit_events_immutable"
  BEFORE UPDATE OR DELETE ON "owner_audit_events"
  FOR EACH ROW EXECUTE FUNCTION "prevent_owner_audit_mutation"();
CREATE TRIGGER "owner_audit_events_no_truncate"
  BEFORE TRUNCATE ON "owner_audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "prevent_owner_audit_mutation"();

-- The app and platform logins must not see owner tables at all.
REVOKE ALL ON "owner_accounts", "owner_credentials", "owner_enrollment_tokens", "owner_challenges",
  "owner_sessions", "owner_recovery_codes", "owner_audit_events" FROM scaleos_rw;
REVOKE ALL ON SEQUENCE "owner_audit_events_seq_seq" FROM scaleos_rw;

-- Console login: its own tables.
GRANT SELECT, INSERT, UPDATE ON "owner_accounts", "owner_credentials", "owner_enrollment_tokens",
  "owner_challenges", "owner_sessions", "owner_recovery_codes" TO scaleos_console_ro;
GRANT SELECT, INSERT ON "owner_audit_events" TO scaleos_console_ro;
GRANT USAGE, SELECT ON SEQUENCE "owner_audit_events_seq_seq" TO scaleos_console_ro;

-- Console login: account and usage data only (column-limited). No names, emails, amounts or text
-- from customer records are reachable; counts use the organization and archive columns only.
GRANT SELECT ("id", "name", "slug", "status", "workspace_type", "created_at", "deleted_at") ON "organizations" TO scaleos_console_ro;
GRANT UPDATE ("status", "updated_at") ON "organizations" TO scaleos_console_ro;
GRANT SELECT ("id", "organization_id", "plan_id", "status", "trial_ends_at", "current_period_end", "created_at") ON "organization_subscriptions" TO scaleos_console_ro;
GRANT UPDATE ("plan_id", "status", "updated_at") ON "organization_subscriptions" TO scaleos_console_ro;
GRANT SELECT ("organization_id", "status", "member_type", "deleted_at") ON "organization_memberships" TO scaleos_console_ro;
GRANT SELECT ("organization_id", "archived_at") ON "projects" TO scaleos_console_ro;
GRANT SELECT ("organization_id", "archived_at", "deleted_at") ON "clients" TO scaleos_console_ro;
GRANT SELECT ON "features", "plans", "plan_features" TO scaleos_console_ro;
GRANT UPDATE ("global_enabled", "global_changed_at", "global_change_reason", "updated_at") ON "features" TO scaleos_console_ro;
GRANT UPDATE ("enabled", "limit_value") ON "plan_features" TO scaleos_console_ro;
GRANT SELECT, INSERT, UPDATE, DELETE ON "organization_feature_entitlements" TO scaleos_console_ro;
-- Suspensions are also written to the customer-visible audit log.
GRANT INSERT ON "audit_events" TO scaleos_console_ro;
