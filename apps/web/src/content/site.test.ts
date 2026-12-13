import { describe, expect, it } from 'vitest';
import { PLANS, PLAN_GRACE_DAYS, PLAN_TRIAL_DAYS } from '@volt/shared/plans';
import { companyPoints, pricing } from './site';

const fmt = (v: number) => v.toLocaleString('en-US');
const row = (label: string) => pricing.comparison.find(([l]) => l === label)?.slice(1);
const plan = (id: string) => pricing.plans.find((p) => p.id === id)!;
const faq = (start: string) => pricing.faq.find((f) => f.q.startsWith(start))!.a;
const tiers = [PLANS.FREE, PLANS.PRO, PLANS.BUSINESS];

describe('pricing copy (F8-10)', () => {
  it('comparison numbers match PLANS', () => {
    const numeric = [
      ['Synced workspaces', 'workspaces'],
      ['Requests per workspace', 'requestsPerWorkspace'],
      ['Chains per workspace', 'chainBoardsPerWorkspace'],
      ['Mocks per collection', 'mocksPerCollection'],
    ] as const;
    for (const [label, key] of numeric) {
      expect(row(label), label).toEqual(tiers.map((t) => fmt(t[key])));
    }
    expect(row('Change history')).toEqual(tiers.map((t) => `${t.changeHistoryDays} days`));
    expect(row('Teams')).toEqual(tiers.map((t) => (t.teams > 0 ? fmt(t.teams) : null)));
    expect(row('Shared team workspaces')).toEqual(tiers.map((t) => (t.sharedWorkspaces ? 'Yes' : null)));
    expect(row('Audit log')).toEqual(tiers.map((t) => (t.auditLog ? 'Yes' : null)));
    expect(row('Seats')?.slice(0, 2)).toEqual([fmt(PLANS.FREE.seats), fmt(PLANS.PRO.seats)]);
    expect(row('Seats')?.[2]).toContain(`${PLANS.BUSINESS.trialSeats} during the trial`);
  });

  it('plan cards quote PLANS numbers', () => {
    expect(plan('free').points).toContain(`${fmt(PLANS.FREE.workspaces)} synced workspaces`);
    expect(plan('free').points).toContain(`${fmt(PLANS.FREE.requestsPerWorkspace)} requests per workspace`);
    expect(plan('pro').points).toContain(`${fmt(PLANS.PRO.chainBoardsPerWorkspace)} chains per workspace`);
    expect(plan('business').points.join('\n')).toContain(`Up to ${PLANS.BUSINESS.teams} teams`);
    expect(plan('business').points.join('\n')).toContain(`${fmt(PLANS.BUSINESS.requestsPerWorkspace)} requests each`);
  });

  it('trial, grace and billing answers match the as-built rules', () => {
    expect(pricing.trialDays).toBe(PLAN_TRIAL_DAYS);
    const trial = faq('How does the trial work');
    expect(trial).toContain('no card');
    expect(trial).toContain(`${PLANS.BUSINESS.trialSeats} seats`);
    expect(trial).not.toMatch(/no charge until|cancel any time/i);
    expect(faq('What happens if I stop paying')).toContain(`${PLAN_GRACE_DAYS} days`);
    expect(faq('How does per-seat billing work')).toContain('pending invite holds a seat');
    const management = [faq('Can I switch'), ...companyPoints.map((c) => c.body)].join('\n');
    expect(management).not.toMatch(/inside the app|billing screen in the app/);
  });

  it('trial buttons: Pro to sign-up then billing, Business to sign-up then a company; Free to download', () => {
    expect(plan('free').cta.href).toBe('/download/');
    expect(plan('pro').cta.href).toBe('/signup/?next=/account/billing/');
    expect(plan('business').cta.href).toBe('/signup/?plan=business');
    for (const id of ['pro', 'business']) expect(plan(id).cta.label).toBe(`Start ${PLAN_TRIAL_DAYS}-day trial`);
  });

  it('paid prices: Pro $6 monthly or $60 yearly, Business $9 per seat monthly or $84 yearly, shown per month', () => {
    expect(plan('pro').price).toEqual({ monthly: '$6', yearly: '$5' }); // 60 / 12
    expect(plan('business').price).toEqual({ monthly: '$9', yearly: '$7' }); // 84 / 12
    for (const id of ['pro', 'business']) expect(plan(id).unit.yearly).toContain('billed yearly');
    // 1 - 84 / (9 * 12) = 22%, the larger of the two savings.
    expect(pricing.yearlySaving).toBe('up to 22%');
  });
});
