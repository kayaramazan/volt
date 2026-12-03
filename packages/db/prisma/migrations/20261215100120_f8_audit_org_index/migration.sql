-- F8 migration A, part 4 (review #7): the company audit index, built without
-- blocking audit inserts. CONCURRENTLY cannot run in a transaction block, so
-- this file holds this one statement only. If it fails half way it leaves an
-- INVALID index (IF NOT EXISTS would then skip it): run
--   DROP INDEX CONCURRENTLY "audit_log_organization_id_created_at_idx";
--   prisma migrate resolve --rolled-back 20261215100120_f8_audit_org_index
-- and deploy again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_log_organization_id_created_at_idx" ON "audit_log"("organization_id", "created_at");
