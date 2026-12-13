-- Billing moved from Stripe to Polar: the provider columns get neutral names.
-- Renames only (no data change), one transaction.
ALTER TABLE "subscriptions" RENAME COLUMN "stripe_customer_id" TO "billing_customer_id";
ALTER TABLE "subscriptions" RENAME COLUMN "stripe_subscription_id" TO "billing_subscription_id";
ALTER TABLE "subscriptions" RENAME COLUMN "stripe_price_id" TO "billing_product_id";
ALTER TABLE "subscriptions" RENAME COLUMN "stripe_synced_at" TO "billing_synced_at";
ALTER INDEX "subscriptions_stripe_subscription_id_key" RENAME TO "subscriptions_billing_subscription_id_key";
