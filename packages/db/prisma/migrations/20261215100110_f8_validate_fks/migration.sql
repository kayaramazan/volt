-- F8 migration A, part 3 (review #7): validate the foreign keys added NOT VALID
-- in 20261215100100. VALIDATE CONSTRAINT scans under SHARE UPDATE EXCLUSIVE,
-- which does not block inserts or updates, so audit_log and subscriptions
-- keep taking writes. Its own migration so the scan does not run while the
-- stronger lock of the ADD is still held.
ALTER TABLE "teams" VALIDATE CONSTRAINT "teams_organization_id_fkey";
ALTER TABLE "team_invites" VALIDATE CONSTRAINT "team_invites_organization_id_fkey";
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_user_id_fkey";
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_organization_id_fkey";
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_team_id_fkey";
ALTER TABLE "audit_log" VALIDATE CONSTRAINT "audit_log_organization_id_fkey";
ALTER TABLE "audit_log" VALIDATE CONSTRAINT "audit_log_team_id_fkey";
