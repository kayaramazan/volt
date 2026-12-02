-- F2-04 / F2-05: email verification, single-use auth tokens, invite role.
--
-- Additive only, no backfill: existing users keep email_verified_at = NULL and
-- are asked to verify only when they send or accept an invite (and only when
-- the server has SMTP). Existing invites get role EDITOR (the old behaviour).
--
-- Rollback: revert the code (old code ignores the new column and table), then
-- optionally:
--   DROP TABLE "auth_tokens";
--   DROP TYPE "AuthTokenPurpose";
--   ALTER TABLE "users" DROP COLUMN "email_verified_at";
--   ALTER TABLE "team_invites" DROP COLUMN "role";

-- AlterTable
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "team_invites" ADD COLUMN "role" "TeamRole" NOT NULL DEFAULT 'EDITOR';

-- CreateEnum
CREATE TYPE "AuthTokenPurpose" AS ENUM ('PASSWORD_RESET', 'EMAIL_VERIFY');

-- CreateTable
CREATE TABLE "auth_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" "AuthTokenPurpose" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "auth_tokens_token_hash_key" ON "auth_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "auth_tokens_user_id_purpose_created_at_idx" ON "auth_tokens"("user_id", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "auth_tokens_expires_at_idx" ON "auth_tokens"("expires_at");

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
