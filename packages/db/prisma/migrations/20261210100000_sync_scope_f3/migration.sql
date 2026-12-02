-- F3 sync scope (docs/decisions/F3.md). Expand-only: new tables/columns with
-- constant defaults, no rewrite of existing rows. F3-02 (chain_boards) and
-- F3-03 (collections.mocks) append their parts below.
--
-- Deploy order: prisma migrate deploy, then the backend, then the desktop.
-- Rollback: revert the backend (old code ignores the new tables), then run
-- the down SQL at the end of this file by hand.

-- F3-01: per-workspace globals, one row per workspace (id = workspace_id).
CREATE TABLE IF NOT EXISTS "workspace_globals" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "variables" JSONB NOT NULL DEFAULT '[]',
    "revision" BIGINT NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_globals_pkey" PRIMARY KEY ("id"),
    -- Inline (not ALTER TABLE ADD CONSTRAINT), so a second run is a no-op.
    CONSTRAINT "workspace_globals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_globals_workspace_id_key" ON "workspace_globals"("workspace_id");

-- F3-02: chain boards, one row per board.
CREATE TABLE IF NOT EXISTS "chain_boards" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "board" JSONB NOT NULL,
    "revision" BIGINT NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chain_boards_pkey" PRIMARY KEY ("id"),
    -- Inline (not ALTER TABLE ADD CONSTRAINT), so a second run is a no-op.
    CONSTRAINT "chain_boards_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "chain_boards_workspace_id_revision_idx" ON "chain_boards"("workspace_id", "revision");

-- F3-03: mock definitions ride on the collection row. Constant default, so
-- no table rewrite; old backends never read or write the column.
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "mocks" JSONB NOT NULL DEFAULT '[]';

-- Last writer of a registry row (F3 review R3): the server logs a conflict
-- only when a different user overwrites it. Nullable, no default: no rewrite.
-- (Also for databases that ran an earlier draft of this migration.)
ALTER TABLE "workspace_globals" ADD COLUMN IF NOT EXISTS "updated_by" UUID;
ALTER TABLE "chain_boards" ADD COLUMN IF NOT EXISTS "updated_by" UUID;

-- Down (manual, after reverting the backend):
--   ALTER TABLE "collections" DROP COLUMN IF EXISTS "mocks";
--   DROP TABLE IF EXISTS "chain_boards";
--   DROP TABLE IF EXISTS "workspace_globals";
