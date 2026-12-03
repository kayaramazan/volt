// F8-02: a billing account is one `subscriptions` row owned by a user XOR a
// company. Pure helpers shared by billing and company services (no DI, no
// plan limits: those come from EntitlementService).
import { PlanTier, SubscriptionStatus, type Subscription } from '@volt/db';
import { effectivePlan, PLAN_TRIAL_DAYS, type PlanState, type PlanTierName } from '@volt/shared';

export type AccountKind = 'user' | 'org';
export interface AccountRef {
  kind: AccountKind;
  id: string;
}

const DAY_MS = 86_400_000;

/** Where-clause of an account's subscription row. */
export function accountWhere(acct: AccountRef): { userId: string } | { organizationId: string } {
  return acct.kind === 'user' ? { userId: acct.id } : { organizationId: acct.id };
}

/** The account a row belongs to (null for a legacy team-only row). */
export function accountOf(sub: Pick<Subscription, 'userId' | 'organizationId'>): AccountRef | null {
  if (sub.organizationId) return { kind: 'org', id: sub.organizationId };
  if (sub.userId) return { kind: 'user', id: sub.userId };
  return null;
}

/** The paid plan an account can buy: Pro for a person, Business for a company. */
export function paidPlanFor(kind: AccountKind): PlanTier {
  return kind === 'user' ? PlanTier.PRO : PlanTier.BUSINESS;
}

/** Row fields of a local trial (no card, no Stripe call). */
export function trialFields(kind: AccountKind, now: Date) {
  return {
    plan: paidPlanFor(kind),
    status: SubscriptionStatus.TRIALING,
    trialEndsAt: new Date(now.getTime() + PLAN_TRIAL_DAYS * DAY_MS),
    trialUsedAt: now,
    graceUntil: null,
  };
}

export interface AccountSummary {
  plan: PlanTierName;
  state: PlanState;
  graceUntil: Date | null;
  trialEndsAt: Date | null;
  /** Period end of a subscription set to cancel. */
  endsAt: Date | null;
  interval: 'MONTH' | 'YEAR' | null;
  /** Purchased seats (Business); trial and plan floors come from entitlements. */
  seats: number;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  trialUsed: boolean;
  /** Has a Stripe customer (portal available). */
  hasCustomer: boolean;
  /** Restricted after a paid plan lapsed: workspaces over the cap are read-only
   *  (false when never paid: growth is blocked only). */
  readOnlyOverflow: boolean;
  /** A charge ever went through (`everPaidAt` set). */
  everPaid: boolean;
}

export function summarize(sub: Subscription | null, now = new Date()): AccountSummary {
  const eff = effectivePlan(sub, now);
  return {
    plan: eff.plan,
    state: eff.state,
    graceUntil: eff.graceUntil,
    trialEndsAt: eff.trialEndsAt,
    endsAt: eff.endsAt,
    interval: sub?.interval ?? null,
    seats: sub?.seats ?? 1,
    currentPeriodEnd: sub?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    trialUsed: !!sub?.trialUsedAt,
    hasCustomer: !!sub?.stripeCustomerId,
    readOnlyOverflow: eff.readOnlyOverflow,
    everPaid: !!sub?.everPaidAt,
  };
}

/** A Stripe subscription that still bills (company delete must wait for it). */
export function hasLiveStripeSubscription(sub: Subscription | null): boolean {
  if (!sub?.stripeSubscriptionId) return false;
  return sub.status !== SubscriptionStatus.CANCELED && sub.status !== SubscriptionStatus.INCOMPLETE_EXPIRED;
}
