-- Security foundation: opt-in multi-factor authentication (TOTP + recovery codes) and passkeys.
-- Additive only. User-level identity tables like "sessions": no organization_id and no RLS.
-- Existing users have no rows here, so their sign-in is unchanged.

CREATE TABLE "user_mfa" (
  "user_id" UUID NOT NULL,
  "secret_encrypted" TEXT NOT NULL,
  "enrollment_session_id" UUID,
  "enrollment_expires_at" TIMESTAMPTZ(6),
  "enabled_at" TIMESTAMPTZ(6),
  "last_used_step" BIGINT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "user_mfa_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "user_mfa_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "user_mfa_recovery_codes" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "code_hash" CHAR(64) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_mfa_recovery_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "user_mfa_recovery_codes_user_id_code_hash_key" ON "user_mfa_recovery_codes"("user_id", "code_hash");

CREATE TABLE "mfa_login_challenges" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "credential_binding" CHAR(64) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mfa_login_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mfa_login_challenges_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "mfa_login_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mfa_login_challenges_token_hash_key" ON "mfa_login_challenges"("token_hash");
CREATE INDEX "mfa_login_challenges_user_id_idx" ON "mfa_login_challenges"("user_id");
CREATE INDEX "mfa_login_challenges_expires_at_idx" ON "mfa_login_challenges"("expires_at");

CREATE TABLE "user_auth_lockouts" (
  "user_id" UUID NOT NULL,
  "scope" VARCHAR(20) NOT NULL,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "lockout_count" INTEGER NOT NULL DEFAULT 0,
  "last_failed_at" TIMESTAMPTZ(6),
  "locked_until" TIMESTAMPTZ(6),
  CONSTRAINT "user_auth_lockouts_pkey" PRIMARY KEY ("user_id", "scope"),
  CONSTRAINT "user_auth_lockouts_scope_check" CHECK ("scope" IN ('mfa', 'reauth')),
  CONSTRAINT "user_auth_lockouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "user_passkeys" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "credential_id" TEXT NOT NULL,
  "public_key" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "device_type" VARCHAR(20),
  "backed_up" BOOLEAN NOT NULL DEFAULT false,
  "name" VARCHAR(80) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_used_at" TIMESTAMPTZ(6),
  CONSTRAINT "user_passkeys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_passkeys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "user_passkeys_credential_id_key" ON "user_passkeys"("credential_id");
CREATE INDEX "user_passkeys_user_id_idx" ON "user_passkeys"("user_id");

CREATE TABLE "webauthn_challenges" (
  "id" UUID NOT NULL,
  "purpose" VARCHAR(20) NOT NULL,
  "challenge" VARCHAR(200) NOT NULL,
  "user_id" UUID,
  "session_id" UUID,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "webauthn_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "webauthn_challenges_purpose_check" CHECK (
    ("purpose" = 'login' AND "user_id" IS NULL AND "session_id" IS NULL)
    OR ("purpose" = 'register' AND "user_id" IS NOT NULL AND "session_id" IS NOT NULL)
  ),
  CONSTRAINT "webauthn_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "webauthn_challenges_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "webauthn_challenges_expires_at_idx" ON "webauthn_challenges"("expires_at");
CREATE INDEX "webauthn_challenges_user_id_idx" ON "webauthn_challenges"("user_id");

-- Explicit, in case this migration runs as a different owner than the default privileges cover.
-- The Owner Console login gets no access.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_mfa", "user_mfa_recovery_codes", "mfa_login_challenges",
  "user_auth_lockouts", "user_passkeys", "webauthn_challenges" TO scaleos_rw;
