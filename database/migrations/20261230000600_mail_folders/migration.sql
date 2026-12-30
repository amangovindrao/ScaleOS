-- Gmail-style folders, stars and categories on cached mail. Additive only.

ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "starred" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "category" VARCHAR(20) NOT NULL DEFAULT 'primary';
