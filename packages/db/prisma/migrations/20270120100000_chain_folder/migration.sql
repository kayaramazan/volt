-- UI-NAV-01: optional one-level group name of a chain board. Expand-only and
-- rerunnable: one nullable column, no backfill.
--
-- Rollback: revert the backend. The column is ignored.

ALTER TABLE "chain_boards" ADD COLUMN IF NOT EXISTS "folder" TEXT;
