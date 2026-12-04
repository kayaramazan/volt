-- F4 change history (docs/decisions/F4.md). Expand-only and rerunnable:
-- every statement is IF [NOT] EXISTS or idempotent. No backfill; history
-- starts at deploy.
--
-- Deploy order: prisma migrate deploy, then the backend, then the desktop.
-- Rollback: revert the backend. Old code writes conflict_log again (a
-- nullable column without an FK is fine for it) and ignores change_log and
-- updated_by. Nothing is dropped here.

-- F4-01: one entry per changed row per push. actor_id has no FK: a deleted
-- account reads as "Deleted user". The workspace FK cascades (hard purge).
CREATE TABLE IF NOT EXISTS "change_log" (
    "id" BIGSERIAL NOT NULL,
    "workspace_id" UUID NOT NULL,
    "table" TEXT NOT NULL,
    "row_id" UUID NOT NULL,
    "revision" BIGINT NOT NULL,
    "op" TEXT NOT NULL,
    "actor_id" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fields" TEXT[],
    "before" JSONB,
    "omitted" TEXT[],

    CONSTRAINT "change_log_pkey" PRIMARY KEY ("id"),
    -- Inline (not ALTER TABLE ADD CONSTRAINT), so a second run is a no-op.
    CONSTRAINT "change_log_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Panel, coalescing and reconstruction.
CREATE INDEX IF NOT EXISTS "change_log_workspace_id_row_id_revision_idx" ON "change_log"("workspace_id", "row_id", "revision" DESC);
-- Retention pruning.
CREATE INDEX IF NOT EXISTS "change_log_workspace_id_at_idx" ON "change_log"("workspace_id", "at");

-- "Last edited by" for every synced table (registry tables already have it).
-- Nullable, no default, no FK: instant, no rewrite.
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "updated_by" UUID;
ALTER TABLE "api_requests" ADD COLUMN IF NOT EXISTS "updated_by" UUID;
ALTER TABLE "environments" ADD COLUMN IF NOT EXISTS "updated_by" UUID;

-- conflict_log takes no new writes. Its RESTRICT FK to users blocked account
-- deletion for anyone who ever overwrote a row: drop it, allow NULL.
ALTER TABLE "conflict_log" DROP CONSTRAINT IF EXISTS "conflict_log_overwritten_by_fkey";
ALTER TABLE "conflict_log" ALTER COLUMN "overwritten_by" DROP NOT NULL;

-- Down (manual, after reverting the backend; not needed for a rollback):
--   DROP TABLE IF EXISTS "change_log";
--   ALTER TABLE "collections" DROP COLUMN IF EXISTS "updated_by";
--   ALTER TABLE "api_requests" DROP COLUMN IF EXISTS "updated_by";
--   ALTER TABLE "environments" DROP COLUMN IF EXISTS "updated_by";
