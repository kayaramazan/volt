-- F6 (docs/decisions/F6.md): new audit actions. Enum values get their own
-- migration so no later statement uses a value in the transaction that added
-- it. Old backends never write these values; Postgres cannot drop enum values
-- (rollback: the values stay, old code ignores them).

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'FOLDER_ACCESS_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'DOCS_PUBLISHED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'DOCS_UNPUBLISHED';
