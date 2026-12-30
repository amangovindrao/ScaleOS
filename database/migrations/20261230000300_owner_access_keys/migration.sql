-- Local Owner Console key codes. Additive only.

CREATE TABLE "owner_access_keys" (
  "id" UUID PRIMARY KEY,
  "owner_id" UUID NOT NULL REFERENCES "owner_accounts"("id") ON DELETE RESTRICT,
  "label" VARCHAR(80) NOT NULL,
  "code_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "revoked_at" TIMESTAMPTZ(6)
);
CREATE INDEX "owner_access_keys_owner_idx" ON "owner_access_keys" ("owner_id");

REVOKE ALL ON "owner_access_keys" FROM scaleos_rw;
GRANT SELECT, INSERT, UPDATE ON "owner_access_keys" TO scaleos_console_ro;
