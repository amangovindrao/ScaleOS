-- Brad-to-Brad shares inside one workspace. Additive only.

CREATE TABLE "brad_shares" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "from_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "to_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "kind" VARCHAR(20) NOT NULL CHECK ("kind" IN ('message', 'task', 'asset', 'info')),
  "title" VARCHAR(200) NOT NULL,
  "body" VARCHAR(4000) NOT NULL,
  "urgent" BOOLEAN NOT NULL DEFAULT false,
  "status" VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'spoken', 'shown')),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "spoken_at" TIMESTAMPTZ(6),
  "shown_at" TIMESTAMPTZ(6)
);
CREATE INDEX "brad_shares_inbox_idx" ON "brad_shares" ("organization_id", "to_user_id", "status", "created_at");

ALTER TABLE "brad_shares" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "brad_shares" FORCE ROW LEVEL SECURITY;
CREATE POLICY "brad_shares_tenant_isolation" ON "brad_shares" USING (
  "organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
) WITH CHECK (
  "organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
);
CREATE POLICY "brad_shares_bypass_guard" ON "brad_shares" AS RESTRICTIVE USING (
  COALESCE(current_setting('app.bypass_rls', true), 'off') <> 'on'
  OR pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER')
) WITH CHECK (
  COALESCE(current_setting('app.bypass_rls', true), 'off') <> 'on'
  OR pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER')
);
