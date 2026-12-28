-- ScaleOn OS — Prompt 1 platform core extensions
-- Additive columns only. Row Level Security policies on these tables already exist and
-- apply unchanged to the new columns.

-- Organization profile (general settings, contact information, address, working days).
ALTER TABLE "organizations"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "business_type" VARCHAR(80),
  ADD COLUMN "website" VARCHAR(300),
  ADD COLUMN "contact_email" VARCHAR(320),
  ADD COLUMN "contact_phone" VARCHAR(32),
  ADD COLUMN "address_line1" VARCHAR(200),
  ADD COLUMN "address_line2" VARCHAR(200),
  ADD COLUMN "city" VARCHAR(120),
  ADD COLUMN "state" VARCHAR(120),
  ADD COLUMN "postal_code" VARCHAR(20),
  ADD COLUMN "country" VARCHAR(2),
  ADD COLUMN "logo_url" VARCHAR(500),
  ADD COLUMN "working_days" JSONB;

-- Localization, branding and team-default settings.
ALTER TABLE "organization_settings"
  ADD COLUMN "time_format" VARCHAR(8) NOT NULL DEFAULT '12h',
  ADD COLUMN "brand_secondary_color" VARCHAR(9),
  ADD COLUMN "default_role_key" VARCHAR(80);

-- Department description.
ALTER TABLE "departments"
  ADD COLUMN "description" TEXT;

-- Team objectives, lifecycle status and visibility.
ALTER TABLE "teams"
  ADD COLUMN "objectives" TEXT,
  ADD COLUMN "status" VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN "visibility" VARCHAR(20) NOT NULL DEFAULT 'organization';

-- Invitation team suggestion, resend and revocation metadata.
ALTER TABLE "organization_invitations"
  ADD COLUMN "team_id" UUID,
  ADD COLUMN "last_sent_at" TIMESTAMPTZ(6),
  ADD COLUMN "revoked_at" TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS "organization_invitations_team_id_idx"
  ON "organization_invitations"("team_id");
