"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.accountWhere = accountWhere;
exports.accountOf = accountOf;
exports.paidPlanFor = paidPlanFor;
exports.trialFields = trialFields;
exports.summarize = summarize;
exports.hasLiveStripeSubscription = hasLiveStripeSubscription;
// F8-02: a billing account is one `subscriptions` row owned by a user XOR a
// company. Pure helpers shared by billing and company services (no DI, no
// plan limits: those come from EntitlementService).
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const DAY_MS = 86_400_000;
/** Where-clause of an account's subscription row. */
function accountWhere(acct) {
    return acct.kind === 'user' ? { userId: acct.id } : { organizationId: acct.id };
}
/** The account a row belongs to (null for a legacy team-only row). */
function accountOf(sub) {
    if (sub.organizationId)
        return { kind: 'org', id: sub.organizationId };
    if (sub.userId)
        return { kind: 'user', id: sub.userId };
    return null;
}
/** The paid plan an account can buy: Pro for a person, Business for a company. */
function paidPlanFor(kind) {
    return kind === 'user' ? db_1.PlanTier.PRO : db_1.PlanTier.BUSINESS;
}
/** Row fields of a local trial (no card, no Stripe call). */
function trialFields(kind, now) {
    return {
        plan: paidPlanFor(kind),
        status: db_1.SubscriptionStatus.TRIALING,
        trialEndsAt: new Date(now.getTime() + shared_1.PLAN_TRIAL_DAYS * DAY_MS),
        trialUsedAt: now,
        graceUntil: null,
    };
}
function summarize(sub, now = new Date()) {
    const eff = (0, shared_1.effectivePlan)(sub, now);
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
function hasLiveStripeSubscription(sub) {
    if (!sub?.stripeSubscriptionId)
        return false;
    return sub.status !== db_1.SubscriptionStatus.CANCELED && sub.status !== db_1.SubscriptionStatus.INCOMPLETE_EXPIRED;
}
//# sourceMappingURL=account.js.map