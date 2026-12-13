// F8-03: EntitlementService helpers that need no database.
import { afterEach, describe, expect, it } from 'vitest';
import { PlanTier } from '@volt/db';
import { PLANS } from '@volt/shared';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AppError } from '../src/common/app.error';

const ent = new EntitlementService();
const ENV = ['POLAR_PRODUCT_PRO_MONTHLY', 'POLAR_PRODUCT_PRO_YEARLY', 'POLAR_PRODUCT_BUSINESS_MONTHLY', 'POLAR_PRODUCT_BUSINESS_YEARLY'];
const sub = (plan: PlanTier, status = 'ACTIVE', extra: Record<string, unknown> = {}) => ({
  plan, status, billingSubscriptionId: null, billingCustomerId: null, currentPeriodEnd: null,
  cancelAtPeriodEnd: false, seats: 1, trialEndsAt: null, graceUntil: null, ...extra,
});

describe('EntitlementService (no DB)', () => {
  afterEach(() => {
    for (const k of ENV) delete process.env[k];
  });

  it('prices: env keys from PLANS; price id maps back per account kind', () => {
    process.env.POLAR_PRODUCT_PRO_MONTHLY = 'price_pm';
    process.env.POLAR_PRODUCT_BUSINESS_YEARLY = 'price_by';
    expect(ent.priceIdFor('PRO', 'MONTH')).toBe('price_pm');
    expect(ent.priceIdFor('PRO', 'YEAR')).toBeNull();
    expect(ent.priceIdFor('FREE', 'MONTH')).toBeNull();
    expect(ent.planFromPriceId('price_pm', 'user')).toEqual({ plan: 'PRO', interval: 'MONTH' });
    expect(ent.planFromPriceId('price_by', 'org')).toEqual({ plan: 'BUSINESS', interval: 'YEAR' });
    // A subscription moved (in Polar's portal) to the other family's product:
    // a company on the Pro product has not paid for Business; a person on a
    // Business product pays more than Pro and keeps Pro.
    expect(ent.planFromPriceId('price_pm', 'org')).toEqual({ plan: 'FREE', interval: 'MONTH' });
    expect(ent.planFromPriceId('price_by', 'user')).toEqual({ plan: 'PRO', interval: 'YEAR' });
    // Not one of ours: the caller keeps the plan. The legacy team plan is not sold.
    expect(ent.planFromPriceId('price_unknown', 'org')).toBeNull();
    expect(ent.planFromPriceId('price_unknown', 'user')).toBeNull();
    expect(PLANS.TEAM_LEGACY_PRO.priceEnv).toEqual({ month: null, year: null });
  });

  it('team accounts map pre-phase-8 FREE/PRO rows to the legacy limits', () => {
    expect(ent.account('team', 't', sub(PlanTier.PRO)).eff.limits).toBe('TEAM_LEGACY_PRO');
    expect(ent.account('team', 't', null).eff.limits).toBe('TEAM_LEGACY_FREE');
    expect(ent.account('org', 'o', null).eff.limits).toBe('TEAM_LEGACY_FREE');
    expect(ent.account('user', 'u', null).eff.limits).toBe('FREE');
  });

  it('assert: at the limit allowed, limit+1 refused with details; features and scope', () => {
    const free = ent.account('user', 'u', null);
    expect(() => ent.assert(free, 'workspaces', 2)).not.toThrow();
    let err: unknown;
    try {
      ent.assert(free, 'workspaces', 3);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(402);
    expect((err as AppError).extra).toEqual({ details: { limit: 'workspaces', max: 3, used: 3, plan: 'FREE', upgradable: true } });
    expect(ent.hasFeature(free, 'auditLog')).toBe(false);
    const biz = ent.account('org', 'o', sub(PlanTier.BUSINESS, 'ACTIVE', { seats: 7, billingSubscriptionId: 's' }));
    expect(ent.limit(biz, 'seats')).toBe(7);
    expect(ent.hasFeature(biz, 'auditLog')).toBe(true);
    expect(ent.seatScope(biz)).toBe('account');
    expect(ent.seatScope(ent.account('org', 'o', null))).toBe('team');
    expect(ent.auditRetentionDays(biz)).toBe(365);
  });
});
