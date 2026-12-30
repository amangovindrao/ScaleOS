-- Daily intern reports record what was worked on. Additive only.

ALTER TABLE "intern_check_ins" ADD COLUMN IF NOT EXISTS "worked_on" VARCHAR(400);
