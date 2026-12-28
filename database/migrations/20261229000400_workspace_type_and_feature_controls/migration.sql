-- Security foundation 4/n: workspace type and feature controls. Additive only.

-- Workspace type picks the UI panel. Entitlements alone control access (plan section 6A).
CREATE TYPE "workspace_type" AS ENUM ('freelancer', 'agency');

ALTER TABLE "organizations"
  ADD COLUMN "workspace_type" "workspace_type" NOT NULL DEFAULT 'agency',
  ADD COLUMN "upgraded_from_type" "workspace_type",
  ADD COLUMN "upgraded_at" TIMESTAMPTZ(6);

-- Backfill from the onboarding answer stored in business_type by the first panel UI.
UPDATE "organizations" SET "workspace_type" = 'freelancer' WHERE lower(btrim("business_type")) = 'freelancer';

-- Global controls for every feature (Owner Console). Global off beats every other setting.
ALTER TABLE "features"
  ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'flag',
  ADD COLUMN "global_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "global_changed_at" TIMESTAMPTZ(6),
  ADD COLUMN "global_change_reason" VARCHAR(300);

ALTER TABLE "features" ADD CONSTRAINT "features_kind_check" CHECK ("kind" IN ('flag', 'limit'));
ALTER TABLE "plan_features" ADD CONSTRAINT "plan_features_limit_check" CHECK ("limit_value" IS NULL OR "limit_value" >= 0);
ALTER TABLE "organization_feature_entitlements"
  ADD CONSTRAINT "organization_feature_entitlements_limit_check" CHECK ("limit_value" IS NULL OR "limit_value" >= 0);

-- Plans gain an audience so onboarding can pick a starting plan by workspace type.
ALTER TABLE "plans" ADD COLUMN "audience" VARCHAR(20) NOT NULL DEFAULT 'any';
ALTER TABLE "plans" ADD CONSTRAINT "plans_audience_check" CHECK ("audience" IN ('any', 'freelancer', 'agency'));
