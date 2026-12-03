-- F8 migration A, part 2: expand only (docs/decisions/F8.md F8-01, F8-02, F8-08).
-- New tables and nullable columns (or constant defaults), no rewrite of
-- existing rows, nothing dropped. Old backends ignore every new column.
--
-- Two foreign keys change their ON DELETE action (constraint swap, no data
-- change): subscriptions.team_id and audit_log.team_id go from CASCADE to
-- SET NULL, so deleting a team keeps the company's billing row and history.
--
-- Rollback: revert the backend, then optionally (only while no BUSINESS row
-- or company-only subscription exists):
--   ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_account_xor";
--   DROP TABLE "organization_members"; DROP TABLE "organizations" CASCADE;
--   and drop the new columns listed below.

-- CreateEnum
CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTH', 'YEAR');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "OrgRole" NOT NULL DEFAULT 'MEMBER',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "teams" ADD COLUMN "organization_id" UUID;

-- AlterTable: company invites (team optional)
ALTER TABLE "team_invites" ADD COLUMN "org_role" "OrgRole",
ADD COLUMN "organization_id" UUID,
ALTER COLUMN "team_id" DROP NOT NULL;

-- AlterTable: billing account = user XOR company
ALTER TABLE "subscriptions" ADD COLUMN "grace_until" TIMESTAMP(3),
ADD COLUMN "interval" "BillingInterval",
ADD COLUMN "organization_id" UUID,
ADD COLUMN "seats" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "stripe_synced_at" TIMESTAMP(3),
ADD COLUMN "trial_ends_at" TIMESTAMP(3),
ADD COLUMN "trial_used_at" TIMESTAMP(3),
ADD COLUMN "user_id" UUID,
ALTER COLUMN "team_id" DROP NOT NULL;

-- A billing account belongs to a user or a company, never both. Legacy rows
-- (team_id only) pass; migration B gives them organization_id.
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_account_xor"
  CHECK (num_nonnulls("user_id", "organization_id") <= 1);

-- AlterTable
ALTER TABLE "audit_log" ADD COLUMN "organization_id" UUID,
ALTER COLUMN "team_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "organizations_owner_id_idx" ON "organizations"("owner_id");
CREATE UNIQUE INDEX "organization_members_user_id_key" ON "organization_members"("user_id");
CREATE INDEX "organization_members_organization_id_joined_at_idx" ON "organization_members"("organization_id", "joined_at");
CREATE INDEX "teams_organization_id_idx" ON "teams"("organization_id");
CREATE INDEX "team_invites_organization_id_idx" ON "team_invites"("organization_id");
CREATE UNIQUE INDEX "subscriptions_user_id_key" ON "subscriptions"("user_id");
CREATE UNIQUE INDEX "subscriptions_organization_id_key" ON "subscriptions"("organization_id");
-- audit_log_organization_id_created_at_idx: built CONCURRENTLY in 20261215100120.

-- AddForeignKey. Keys on existing tables are added NOT VALID (no scan under
-- the SHARE ROW EXCLUSIVE lock, so audited writes are not blocked) and
-- validated in 20261215100110 under SHARE UPDATE EXCLUSIVE (review #7).
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "teams" ADD CONSTRAINT "teams_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- Swap ON DELETE CASCADE -> SET NULL (team delete keeps billing and history).
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_team_id_fkey";
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_team_id_fkey";
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
