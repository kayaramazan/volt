-- F5 collaboration (docs/decisions/F5.md). Expand-only and rerunnable: new
-- tables only, every statement IF NOT EXISTS, constraints inline. No changes
-- to existing tables, no backfill.
--
-- Deploy order: prisma migrate deploy, then the backend, then the desktop.
-- Rollback: revert the backend; the tables are ignored.

-- F5-01: comments. row_id and author_id have no FK on purpose (rows
-- soft-delete; a deleted account reads as "Deleted user").
CREATE TABLE IF NOT EXISTS "comments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "table" TEXT NOT NULL,
    "row_id" UUID NOT NULL,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "mentions" UUID[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMP(3),

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "comments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "comments_workspace_id_table_row_id_id_idx" ON "comments"("workspace_id", "table", "row_id", "id");

-- F5-02: in-app notifications. Cascade FKs only.
CREATE TABLE IF NOT EXISTS "notifications" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "notifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "notifications_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_user_id_comment_id_key" ON "notifications"("user_id", "comment_id");
CREATE INDEX IF NOT EXISTS "notifications_user_id_id_idx" ON "notifications"("user_id", "id" DESC);
-- Cascade deletes from comments and workspaces.
CREATE INDEX IF NOT EXISTS "notifications_comment_id_idx" ON "notifications"("comment_id");
CREATE INDEX IF NOT EXISTS "notifications_workspace_id_idx" ON "notifications"("workspace_id");
