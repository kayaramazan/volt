-- F8 second review, must-fix 1: "ever paid" is a recorded fact, not a date
-- heuristic. Expand only: one nullable column, then an idempotent backfill.
--
-- Backfill rule (rows with a Stripe subscription only; hand-granted and
-- local-trial rows never paid):
--   * status ACTIVE: Stripe marks a subscription active only once an invoice
--     is paid, so it has paid.
--   * status PAST_DUE / UNPAID / CANCELED / PAUSED without a trial end: the
--     pre-phase-8 checkout charged at once and a failed first charge stays
--     INCOMPLETE, so a lapsed row with no trial had at least one paid period.
--   * A lapsed row with a trial end (phase 8 trial then a declined first
--     charge), TRIALING and INCOMPLETE* rows stay NULL.
-- The time is unknown for old rows; the migration time is used.
--
-- Down: ALTER TABLE "subscriptions" DROP COLUMN "ever_paid_at"; (old code ignores it)
ALTER TABLE "subscriptions" ADD COLUMN "ever_paid_at" TIMESTAMP(3);

UPDATE "subscriptions"
SET "ever_paid_at" = CURRENT_TIMESTAMP
WHERE "ever_paid_at" IS NULL
  AND "stripe_subscription_id" IS NOT NULL
  AND (
    "status" = 'ACTIVE'::"SubscriptionStatus"
    OR ("status" IN ('PAST_DUE', 'UNPAID', 'CANCELED', 'PAUSED') AND "trial_ends_at" IS NULL)
  );
