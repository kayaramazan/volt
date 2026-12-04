-- F6b fork and merge (docs/decisions/F6.md). Expand-only and rerunnable: new
-- tables, three nullable columns, one relaxed NOT NULL. No backfill.
--
-- Rollback: revert the backend. The tables and columns are ignored. An older
-- backend lists notifications through the comment relation, so delete
-- `docs_offline` rows (comment_id IS NULL) before rolling back past F6b.

ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "fork_id" UUID;

-- F6b-00: a docs-offline notification has no comment.
ALTER TABLE "notifications" ALTER COLUMN "comment_id" DROP NOT NULL;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "subject_id" UUID;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "subject_title" TEXT;
ALTER TABLE "published_docs" ADD COLUMN IF NOT EXISTS "offline_notified_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "collection_forks" (
    "id" UUID NOT NULL,
    "source_workspace_id" UUID,
    "source_collection_id" UUID NOT NULL,
    "fork_workspace_id" UUID NOT NULL,
    "fork_collection_id" UUID NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_forks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "collection_forks_source_workspace_id_fkey" FOREIGN KEY ("source_workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "collection_forks_fork_workspace_id_fkey" FOREIGN KEY ("fork_workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "collection_forks_fork_workspace_id_fork_collection_id_key"
    ON "collection_forks"("fork_workspace_id", "fork_collection_id");
CREATE INDEX IF NOT EXISTS "collection_forks_source_workspace_id_idx" ON "collection_forks"("source_workspace_id");

CREATE TABLE IF NOT EXISTS "fork_rows" (
    "fork_id" UUID NOT NULL,
    "table" TEXT NOT NULL,
    "source_row_id" UUID NOT NULL,
    "fork_row_id" UUID NOT NULL,
    "base" JSONB NOT NULL,

    CONSTRAINT "fork_rows_pkey" PRIMARY KEY ("fork_id", "source_row_id"),
    CONSTRAINT "fork_rows_fork_id_fkey" FOREIGN KEY ("fork_id") REFERENCES "collection_forks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "fork_rows_fork_id_fork_row_id_key" ON "fork_rows"("fork_id", "fork_row_id");
