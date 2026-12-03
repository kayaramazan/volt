// F8 review round 1 (Dev A), no DB: Stripe outage -> 503, old-desktop plan
// mapping, seat-change terms.
import { describe, it, expect } from 'vitest';
import { GlobalExceptionFilter, isStripeUnavailable } from '../src/common/filters/global-exception.filter';
import { legacyPanelPlan } from '../src/billing/billing.service';
import { seatChangeTerms } from '../src/billing/account-billing.service';

const run = (e: unknown) => {
  const out: { status?: number; body?: unknown } = {};
  const res = { status: (s: number) => ((out.status = s), { json: (b: unknown) => void (out.body = b) }) };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'POST', url: '/x' }) }) };
  const filter = new GlobalExceptionFilter();
  (filter as unknown as { logger: { error: () => void } }).logger = { error: () => {} };
  filter.catch(e, host as never);
  return out;
};

describe('F8 review #10: Stripe outage', () => {
  it('connection, API and rate-limit errors are 503 BILLING_UNAVAILABLE; others unchanged', () => {
    for (const type of ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError']) {
      const e = Object.assign(new Error('boom'), { type });
      expect(isStripeUnavailable(e)).toBe(true);
      expect(run(e)).toMatchObject({ status: 503, body: { error: { code: 'BILLING_UNAVAILABLE' } } });
    }
    expect(run(Object.assign(new Error('bad'), { type: 'StripeInvalidRequestError' })).status).toBe(500);
    expect(run(new Error('x')).status).toBe(500);
  });
});

describe('F8 review #5: old desktop panel plan', () => {
  it('PRO only for a paid plan in active, trial or grace', () => {
    for (const plan of ['PRO', 'BUSINESS', 'TEAM_LEGACY_PRO'] as const) {
      for (const state of ['active', 'trial', 'grace'] as const) expect(legacyPanelPlan({ plan, state })).toBe('PRO');
      expect(legacyPanelPlan({ plan, state: 'restricted' })).toBe('FREE');
    }
    expect(legacyPanelPlan({ plan: 'TEAM_LEGACY_FREE', state: 'active' })).toBe('FREE');
    expect(legacyPanelPlan({ plan: 'FREE', state: 'active' })).toBe('FREE');
  });
});

describe('F8 deviation 2: seat change terms', () => {
  it('decrease: released now, billed from renewal, no refund; increase: now', () => {
    const end = new Date('2027-01-01T00:00:00Z');
    expect(seatChangeTerms(5, 3, end)).toEqual({ from: 5, to: 3, seatsAdded: null, seatsReleased: 'now', billedFrom: end.toISOString(), refund: false });
    expect(seatChangeTerms(3, 5, end)).toMatchObject({ seatsAdded: 'now', seatsReleased: null, billedFrom: 'now' });
    expect(seatChangeTerms(3, 3, end)).toMatchObject({ seatsAdded: null, seatsReleased: null, billedFrom: null });
  });
});
