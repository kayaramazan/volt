-- F6b (docs/decisions/F6.md): new audit actions, in their own migration so no
-- later statement uses a value in the transaction that added it. Old backends
-- never write these values; Postgres cannot drop enum values.

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'FORK_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'FORK_MERGED';
