-- F8 migration B: idempotent backfill (docs/decisions/F8.md F8-01, F8-02,
-- F8-07 order step 2). Inserts and updates only; nothing is deleted. Every
-- step skips rows that are already done, so a second run changes nothing.
-- The whole file is one DO block so a test can run it against a fixture
-- (apps/backend/test/f8-migration.test.ts).
--
-- 1. One company per team owner, named after the owner's earliest team, with
--    all of that owner's teams. The owner becomes company OWNER.
-- 2. Every other team member gets one company membership in their primary
--    company: the one where they own a team (step 1), else the company of
--    their earliest joined_at. Their other team memberships stay: guests.
-- 3. Subscriptions: per company, one legacy team subscription becomes the
--    company's billing account (best first: paid and active, then latest
--    period end). Plans map to TEAM_LEGACY_PRO / TEAM_LEGACY_FREE (user
--    decision 3); a hand-granted active Pro row without Stripe also maps to
--    TEAM_LEGACY_PRO (review #12). A paid row in past_due/unpaid/paused gets
--    a 14-day grace from now (user decision 1); incomplete gets none. The other rows keep team_id
--    only and are listed by the report view below; they are not cancelled.
--    Companies without any subscription get a TEAM_LEGACY_FREE row.
-- 4. audit_log.organization_id from the team.
-- 5. Report: view f8_report_multi_paid_owners lists owners with more than one
--    paid team subscription (SELECT * FROM f8_report_multi_paid_owners).
--
-- Down (data, after reverting the backend): old code reads plan FREE|PRO only.
--   UPDATE subscriptions SET plan = 'PRO'  WHERE plan IN ('TEAM_LEGACY_PRO', 'BUSINESS');
--   UPDATE subscriptions SET plan = 'FREE' WHERE plan = 'TEAM_LEGACY_FREE';
--   DROP VIEW IF EXISTS f8_report_multi_paid_owners;

DO $f8$
DECLARE
  multi_paid integer;
  comped integer;
BEGIN
  -- 0. Pro rows granted by hand (no Stripe subscription): kept as
  --    TEAM_LEGACY_PRO in step 3a (review #12). Reported for the deploy log.
  SELECT count(*) INTO comped FROM "subscriptions"
  WHERE "plan" = 'PRO'::"PlanTier" AND "stripe_subscription_id" IS NULL
    AND "team_id" IS NOT NULL AND "organization_id" IS NULL AND "user_id" IS NULL;
  IF comped > 0 THEN
    RAISE NOTICE 'F8 backfill: % hand-granted Pro team subscription(s) without Stripe; kept as TEAM_LEGACY_PRO', comped;
  END IF;

  -- 1a. Companies for owners of teams without a company.
  INSERT INTO "organizations" ("id", "name", "owner_id", "created_at", "updated_at")
  SELECT gen_random_uuid(), ft."name", ft."owner_id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM (
    SELECT DISTINCT ON (t."owner_id") t."owner_id", t."name"
    FROM "teams" t
    WHERE t."organization_id" IS NULL
    ORDER BY t."owner_id", t."created_at", t."id"
  ) ft
  WHERE NOT EXISTS (
    SELECT 1 FROM "organizations" o
    WHERE o."owner_id" = ft."owner_id" AND o."deleted_at" IS NULL
  )
  -- Rerun after a rollback (QA D6): an owner who is already in a company
  -- gets no second company; 1b puts the team in the company they are in.
    AND NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    JOIN "organizations" mo ON mo."id" = m."organization_id" AND mo."deleted_at" IS NULL
    WHERE m."user_id" = ft."owner_id"
  );

  -- 1b. Teams join their owner's company, else the company the owner is in.
  UPDATE "teams" t
  SET "organization_id" = COALESCE(
    (SELECT o."id" FROM "organizations" o
      WHERE o."owner_id" = t."owner_id" AND o."deleted_at" IS NULL
      ORDER BY o."created_at", o."id"
      LIMIT 1),
    (SELECT m."organization_id" FROM "organization_members" m
       JOIN "organizations" mo ON mo."id" = m."organization_id" AND mo."deleted_at" IS NULL
      WHERE m."user_id" = t."owner_id")
  )
  WHERE t."organization_id" IS NULL;

  -- 1c. Owners are company OWNER (before members, so owning wins).
  INSERT INTO "organization_members" ("id", "organization_id", "user_id", "role", "joined_at")
  SELECT gen_random_uuid(), o."id", o."owner_id", 'OWNER'::"OrgRole", o."created_at"
  FROM "organizations" o
  WHERE o."deleted_at" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "organization_members" m WHERE m."user_id" = o."owner_id")
  ON CONFLICT ("user_id") DO NOTHING;

  -- 2. Everyone else: primary company = company of the earliest joined_at.
  INSERT INTO "organization_members" ("id", "organization_id", "user_id", "role", "joined_at")
  SELECT gen_random_uuid(), p."organization_id", p."user_id", 'MEMBER'::"OrgRole", p."joined_at"
  FROM (
    SELECT DISTINCT ON (tm."user_id") tm."user_id", t."organization_id", tm."joined_at"
    FROM "team_members" tm
    JOIN "teams" t ON t."id" = tm."team_id"
    JOIN "organizations" o ON o."id" = t."organization_id" AND o."deleted_at" IS NULL
    WHERE NOT EXISTS (SELECT 1 FROM "organization_members" m WHERE m."user_id" = tm."user_id")
    ORDER BY tm."user_id", tm."joined_at", tm."id"
  ) p
  ON CONFLICT ("user_id") DO NOTHING;

  -- 3a. One legacy team subscription per company becomes its account.
  UPDATE "subscriptions" s
  SET "organization_id" = pick."org_id",
      "plan" = CASE
        WHEN (s."stripe_subscription_id" IS NOT NULL
              AND (s."plan" = 'PRO'::"PlanTier"
                   OR s."status" IN ('PAST_DUE', 'UNPAID', 'INCOMPLETE', 'PAUSED')))
          -- Review #12: Pro granted by hand (no Stripe id) stays Pro.
          OR (s."stripe_subscription_id" IS NULL AND s."plan" = 'PRO'::"PlanTier"
              AND s."status" IN ('ACTIVE', 'TRIALING'))
          THEN 'TEAM_LEGACY_PRO'::"PlanTier"
        ELSE 'TEAM_LEGACY_FREE'::"PlanTier"
      END,
      -- A free row has nothing to lapse: it stays usable (user decision 5).
      "status" = CASE
        WHEN (s."stripe_subscription_id" IS NOT NULL
              AND (s."plan" = 'PRO'::"PlanTier"
                   OR s."status" IN ('PAST_DUE', 'UNPAID', 'INCOMPLETE', 'PAUSED')))
          -- Review #12: Pro granted by hand (no Stripe id) stays Pro.
          OR (s."stripe_subscription_id" IS NULL AND s."plan" = 'PRO'::"PlanTier"
              AND s."status" IN ('ACTIVE', 'TRIALING'))
          THEN s."status"
        ELSE 'ACTIVE'::"SubscriptionStatus"
      END,
      "grace_until" = CASE
        -- Incomplete (first payment never made) is not a lapse: no grace (review #6).
        WHEN s."stripe_subscription_id" IS NOT NULL
             AND s."status" IN ('PAST_DUE', 'UNPAID', 'PAUSED')
          THEN CURRENT_TIMESTAMP + INTERVAL '14 days'
        ELSE s."grace_until"
      END,
      "updated_at" = CURRENT_TIMESTAMP
  FROM (
    SELECT DISTINCT ON (t."organization_id") t."organization_id" AS "org_id", s2."id" AS "sub_id"
    FROM "subscriptions" s2
    JOIN "teams" t ON t."id" = s2."team_id"
    WHERE s2."organization_id" IS NULL AND s2."user_id" IS NULL AND t."organization_id" IS NOT NULL
    ORDER BY t."organization_id",
             (s2."plan" = 'PRO'::"PlanTier" AND s2."status" IN ('ACTIVE', 'TRIALING')) DESC,
             (s2."stripe_subscription_id" IS NOT NULL) DESC,
             s2."current_period_end" DESC NULLS LAST,
             s2."created_at", s2."id"
  ) pick
  WHERE s."id" = pick."sub_id"
    AND NOT EXISTS (SELECT 1 FROM "subscriptions" x WHERE x."organization_id" = pick."org_id");

  -- 3b. Companies with no subscription row land on TEAM_LEGACY_FREE.
  INSERT INTO "subscriptions" ("id", "organization_id", "plan", "status", "seats", "created_at", "updated_at")
  SELECT gen_random_uuid(), o."id", 'TEAM_LEGACY_FREE'::"PlanTier", 'ACTIVE'::"SubscriptionStatus", 1,
         CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM "organizations" o
  WHERE o."deleted_at" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "subscriptions" x WHERE x."organization_id" = o."id");

  -- 4. Audit rows belong to the team's company.
  UPDATE "audit_log" a
  SET "organization_id" = t."organization_id"
  FROM "teams" t
  WHERE a."team_id" = t."id" AND a."organization_id" IS NULL AND t."organization_id" IS NOT NULL;

  -- 5. Report of owners with more than one paid team subscription.
  EXECUTE $v$
    CREATE OR REPLACE VIEW "f8_report_multi_paid_owners" AS
    SELECT t."owner_id",
           count(*)::int AS "paid_subscriptions",
           array_agg(s."stripe_subscription_id" ORDER BY s."created_at") AS "stripe_subscription_ids",
           array_agg(t."id" ORDER BY s."created_at") AS "team_ids"
    FROM "subscriptions" s
    JOIN "teams" t ON t."id" = s."team_id"
    WHERE s."stripe_subscription_id" IS NOT NULL
      AND s."status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID')
    GROUP BY t."owner_id"
    HAVING count(*) > 1
  $v$;

  SELECT count(*) INTO multi_paid FROM "f8_report_multi_paid_owners";
  IF multi_paid > 0 THEN
    RAISE NOTICE 'F8 backfill: % owner(s) have more than one paid team subscription; see f8_report_multi_paid_owners', multi_paid;
  END IF;
END
$f8$;
