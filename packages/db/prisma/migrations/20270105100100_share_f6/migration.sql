-- F6 sharing (docs/decisions/F6.md). Expand-only and rerunnable: one nullable
-- column, one partial index, one new table. No backfill, no change to existing
-- rows.
--
-- Deploy order: prisma migrate deploy, then the backend, then the desktop.
-- Rollback: revert the backend; the column and table are ignored (published
-- pages go offline until the redeploy).

-- F6-02: folder write allowlist. NULL = no rule, '{}' = owners only.
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "editors" UUID[];
-- Lets a push find out in one cheap probe whether a workspace has any rule.
CREATE INDEX IF NOT EXISTS "collections_workspace_id_editors_idx"
    ON "collections"("workspace_id") WHERE "editors" IS NOT NULL;

-- F6-04: published documentation pages. collection_id and published_by have
-- no FK on purpose (collections soft-delete; a deleted account reads as no
-- publisher).
CREATE TABLE IF NOT EXISTS "published_docs" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "published_by" UUID,
    "title" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '{}',
    "source_revision" BIGINT NOT NULL,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "published_docs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "published_docs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "published_docs_slug_key" ON "published_docs"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "published_docs_workspace_id_collection_id_key" ON "published_docs"("workspace_id", "collection_id");
