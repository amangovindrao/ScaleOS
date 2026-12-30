-- Client assignment and next connect time. Additive only.

ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "assigned_to_user_id" UUID REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "next_follow_up_at" TIMESTAMPTZ(6);
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "follow_up_note" VARCHAR(2000);
CREATE INDEX IF NOT EXISTS "clients_assigned_idx" ON "clients" ("organization_id", "assigned_to_user_id");
CREATE INDEX IF NOT EXISTS "clients_follow_up_idx" ON "clients" ("organization_id", "next_follow_up_at");
