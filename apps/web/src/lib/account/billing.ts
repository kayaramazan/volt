// Pure billing view rules (F8-ui B2): when the checkout card shows, what the
// Stripe return page says, and the placeholder price line. Prices come from
// the site copy (src/content/site.ts) until the user approves real ones.
import type { BillingStatus, Interval, PlanTierName } from './types';

export type CheckoutReturn = 'confirming' | 'paid' | 'processing' | 'canceled';

/** After `/refresh` on `?checkout=success`: paid once Stripe's subscription is synced and live. */
export function checkoutState(s: Pick<BillingStatus, 'interval' | 'state' | 'plan'>): 'paid' | 'processing' {
  return s.interval !== null && s.plan !== 'FREE' && (s.state === 'active' || s.state === 'trial') ? 'paid' : 'processing';
}

/**
 * The "Choose a plan" card: no Stripe subscription yet (free, local trial),
 * or a lapsed one past grace. A live subscription changes in the portal
 * (the server answers 409 SUBSCRIPTION_ACTIVE to a second checkout).
 */
export function showCheckout(s: Pick<BillingStatus, 'interval' | 'state' | 'plan'>): boolean {
  return s.interval === null || s.state === 'restricted' || s.plan === 'FREE';
}

interface PricedPlan {
  id: string;
  price: { monthly: string; yearly: string };
  unit: { monthly: string; yearly: string };
}

/** "$[YEARLY PRICE] per seat / month, billed yearly" from the site copy; null when unknown. */
export function priceFor(plans: readonly PricedPlan[], plan: PlanTierName, interval: Interval | null): string | null {
  if (!interval || (plan !== 'PRO' && plan !== 'BUSINESS')) return null;
  const p = plans.find((x) => x.id === plan.toLowerCase());
  if (!p) return null;
  const key = interval === 'YEAR' ? 'yearly' : 'monthly';
  return `${p.price[key]} ${p.unit[key]}`;
}

/**
 * Company delete is refused (409 SUBSCRIPTION_ACTIVE) while a Stripe
 * subscription still bills; pre-disable when that is certain from the
 * summary (a synced subscription that is active, trialing or set to cancel).
 * Other cases are left to the server's answer.
 */
export function subscriptionBlocksDelete(
  s: Pick<BillingStatus, 'interval' | 'state' | 'hasCustomer' | 'cancelAtPeriodEnd'>,
): boolean {
  return s.interval !== null && s.hasCustomer && (s.state === 'active' || s.state === 'trial' || s.cancelAtPeriodEnd);
}
