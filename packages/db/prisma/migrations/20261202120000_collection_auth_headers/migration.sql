-- Folder-level auth + headers on collections, inherited by the requests below.
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "auth" JSONB NOT NULL DEFAULT '{"type":"inherit"}';
ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "headers" JSONB NOT NULL DEFAULT '[]';
