// F8-03/F8-04: the plan table and the pure effectivePlan evaluation.
import { describe, expect, it } from 'vitest';
import {
  FREE_TEAM,
  PLANS,
  PLAN_LIMITS,
  PLAN_GRACE_DAYS,
  PLAN_TIER_NAMES,
  effectivePlan,
  planLimit,
  teamLegacyTier,
  withinLimit,
  type PlanSubscriptionInput,
} from '@volt/shared';

const DAY = 86_400_000;
const NOW = new Date('2026-12-10T12:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

describe('PLANS table', () => {
  it('has a row for every tier and the roadmap placeholder values', () => {
    expect(Object.keys(PLANS).sort()).toEqual([...PLAN_TIER_NAMES].sort());
    expect(PLANS.FREE).toMatchObject({ workspaces: 3, requestsPerWorkspace: 500, chainBoardsPerWorkspace: 10, mocksPerCollection: 20, changeHistoryDays: 7, auditLog: false, collaboration: false, folderPermissions: false, forks: false });
    // Small teams are free while FREE_TEAM.enabled; off = 1 seat, no teams.
    expect(FREE_TEAM).toMatchObject({ enabled: true, seats: 5, teams: 1 });
    expect(PLANS.FREE).toMatchObject({ seats: 5, trialSeats: 5, teams: 1, sharedWorkspaces: true });
    expect(PLANS.PRO).toMatchObject({ seats: 1, teams: 0, workspaces: 20, requestsPerWorkspace: 5_000, chainBoardsPerWorkspace: 200, mocksPerCollection: 100, sharedWorkspaces: false, changeHistoryDays: 30, auditLog: false });
    // D5 / F8QA-06: legacy rows keep the pre-phase-8 behaviour, no team cap.
    expect(PLANS.TEAM_LEGACY_FREE.teams).toBe(Number.POSITIVE_INFINITY);
    expect(PLANS.TEAM_LEGACY_PRO.teams).toBe(Number.POSITIVE_INFINITY);
    expect(PLANS.BUSINESS).toMatchObject({ trialSeats: 10, teams: 10, workspaces: 100, requestsPerWorkspace: 20_000, chainBoardsPerWorkspace: 200, mocksPerCollection: 100, sharedWorkspaces: true, changeHistoryDays: 90, auditLog: true });
    expect(PLAN_GRACE_DAYS).toBe(14);
  });

  it('legacy rows equal the pre-phase-8 PLAN_LIMITS (derived re-export)', () => {
    expect(PLAN_LIMITS).toEqual({
      FREE: { maxMembers: 5, maxWorkspaces: 3 },
      PRO: { maxMembers: 100, maxWorkspaces: 25 },
    });
    expect(PLANS.TEAM_LEGACY_FREE.scope).toBe('team');
    expect(PLANS.TEAM_LEGACY_PRO.scope).toBe('team');
  });

  it('maps pre-phase-8 team plan names to legacy rows', () => {
    expect(teamLegacyTier('FREE')).toBe('TEAM_LEGACY_FREE');
    expect(teamLegacyTier('PRO')).toBe('TEAM_LEGACY_PRO');
    expect(teamLegacyTier('TEAM_LEGACY_PRO')).toBe('TEAM_LEGACY_PRO');
    expect(teamLegacyTier('BUSINESS')).toBe('BUSINESS');
  });
});

describe('effectivePlan', () => {
  // Ever paid = `everPaidAt` set by billing on the first ACTIVE sync (2nd pass must-fix 1).
  const paid = { billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1', currentPeriodEnd: at(-20), everPaidAt: at(-50) };
  type Row = [string, PlanSubscriptionInput | null, Partial<ReturnType<typeof effectivePlan>>];
  const rows: Row[] = [
    ['no subscription → FREE active', null, { plan: 'FREE', state: 'active', limits: 'FREE', readOnlyOverflow: false }],
    ['active Pro', { plan: 'PRO', status: 'ACTIVE', ...paid }, { plan: 'PRO', state: 'active', limits: 'PRO', graceUntil: null }],
    ['active, cancel at period end → still active, endsAt set', { ...paid, plan: 'PRO', status: 'ACTIVE', cancelAtPeriodEnd: true, currentPeriodEnd: at(5) }, { state: 'active', endsAt: at(5) }],
    ['Stripe trialing', { plan: 'BUSINESS', status: 'TRIALING', trialEndsAt: at(3), ...paid }, { state: 'trial', trialEndsAt: at(3), limits: 'BUSINESS' }],
    ['local trial running', { plan: 'BUSINESS', status: 'TRIALING', trialEndsAt: at(1) }, { state: 'trial', trialEndsAt: at(1), limits: 'BUSINESS' }],
    ['local trial ended, inside derived grace', { plan: 'BUSINESS', status: 'TRIALING', trialEndsAt: at(-1) }, { state: 'grace', graceUntil: at(13), limits: 'BUSINESS' }],
    ['local trial ended, stored graceUntil wins', { plan: 'PRO', status: 'ACTIVE', trialEndsAt: at(-1), graceUntil: at(2) }, { state: 'grace', graceUntil: at(2) }],
    ['local trial ended past grace, never paid → restricted, growth-only', { plan: 'PRO', status: 'TRIALING', trialEndsAt: at(-15) }, { state: 'restricted', limits: 'FREE', readOnlyOverflow: false }],
    ['past_due inside grace keeps paid limits', { plan: 'PRO', status: 'PAST_DUE', graceUntil: at(1), ...paid }, { state: 'grace', limits: 'PRO', graceUntil: at(1) }],
    ['past_due exactly at graceUntil → restricted', { plan: 'PRO', status: 'PAST_DUE', graceUntil: NOW, ...paid }, { state: 'restricted', limits: 'FREE', readOnlyOverflow: true }],
    ['unpaid past grace → restricted read-only overflow', { plan: 'PRO', status: 'UNPAID', graceUntil: at(-1), ...paid }, { state: 'restricted', limits: 'FREE', readOnlyOverflow: true }],
    ['canceled, Stripe sub id cleared but customer kept → still counts as paid', { plan: 'BUSINESS', status: 'CANCELED', graceUntil: at(-1), billingCustomerId: 'cus_1', everPaidAt: at(-50) }, { state: 'restricted', readOnlyOverflow: true }],
    ['canceled without graceUntil derives it from the period end', { ...paid, plan: 'PRO', status: 'CANCELED', currentPeriodEnd: at(-3) }, { state: 'grace', graceUntil: at(11) }],
    ['lapsed with no dates at all → restricted', { plan: 'PRO', status: 'UNPAID', billingSubscriptionId: 'sub_1' }, { state: 'restricted', graceUntil: null, readOnlyOverflow: false }],
    ['incomplete (first payment never went through) → never billed, no grace', { plan: 'PRO', status: 'INCOMPLETE', billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1' }, { plan: 'FREE', state: 'active', limits: 'FREE', graceUntil: null, readOnlyOverflow: false }],
    ['incomplete_expired after a local trial ended → never billed', { plan: 'BUSINESS', status: 'INCOMPLETE_EXPIRED', trialEndsAt: at(-3), billingCustomerId: 'cus_1' }, { plan: 'FREE', state: 'active', readOnlyOverflow: false }],
    ['incomplete checkout during a running local trial keeps the trial', { plan: 'BUSINESS', status: 'INCOMPLETE', trialEndsAt: at(2) }, { state: 'trial', limits: 'BUSINESS' }],
    ['Stripe ids but never ACTIVE → growth-only', { plan: 'PRO', status: 'PAST_DUE', graceUntil: at(-1), billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1', currentPeriodEnd: at(-20) }, { state: 'restricted', readOnlyOverflow: false }],
    // Trial → checkout → first charge declined: Stripe moves the period forward (past_due), but
    // nothing was ever paid. Past grace the account stays writable; only growth is blocked.
    ['trial, buy, first charge declined (period advanced), past grace → growth-only, not read-only', { plan: 'BUSINESS', status: 'PAST_DUE', billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1', trialEndsAt: at(-45), currentPeriodEnd: at(-15), graceUntil: at(-1), everPaidAt: null }, { state: 'restricted', limits: 'FREE', readOnlyOverflow: false }],
    ['the same account after one paid charge → read-only overflow past grace', { plan: 'BUSINESS', status: 'PAST_DUE', billingSubscriptionId: 'sub_1', trialEndsAt: at(-45), currentPeriodEnd: at(-15), graceUntil: at(-1), everPaidAt: at(-44).toISOString() }, { state: 'restricted', readOnlyOverflow: true }],
    ['paused is lapsed', { plan: 'PRO', status: 'PAUSED', graceUntil: at(4), ...paid }, { state: 'grace' }],
    ['legacy Pro team lapsed → legacy Free limits, never read-only', { plan: 'TEAM_LEGACY_PRO', status: 'CANCELED', graceUntil: at(-1), ...paid }, { state: 'restricted', limits: 'TEAM_LEGACY_FREE', readOnlyOverflow: false }],
    ['legacy Free team', { plan: 'TEAM_LEGACY_FREE', status: 'ACTIVE' }, { state: 'active', limits: 'TEAM_LEGACY_FREE' }],
    ['unknown plan string falls back to FREE', { plan: 'GOLD', status: 'ACTIVE' }, { plan: 'FREE', limits: 'FREE' }],
    ['paying again (active) lifts restriction', { plan: 'PRO', status: 'ACTIVE', graceUntil: at(-30), ...paid }, { state: 'active', limits: 'PRO', graceUntil: null, readOnlyOverflow: false }],
    ['ISO string dates are accepted', { plan: 'PRO', status: 'PAST_DUE', graceUntil: at(1).toISOString(), ...paid }, { state: 'grace', graceUntil: at(1) }],
  ];
  it.each(rows)('%s', (_name, sub, expected) => {
    expect(effectivePlan(sub, NOW)).toMatchObject(expected);
  });

  it('uses the given fallback when there is no subscription (or an incomplete one)', () => {
    expect(effectivePlan(null, NOW, 'TEAM_LEGACY_FREE')).toMatchObject({ plan: 'TEAM_LEGACY_FREE', limits: 'TEAM_LEGACY_FREE' });
    expect(effectivePlan({ plan: 'BUSINESS', status: 'INCOMPLETE' }, NOW, 'TEAM_LEGACY_FREE')).toMatchObject({ limits: 'TEAM_LEGACY_FREE', state: 'active' });
  });
});

describe('planLimit / withinLimit', () => {
  it('seats: trial seats while trialing, purchased quantity when active, plan floor when restricted', () => {
    expect(planLimit({ limits: 'BUSINESS', state: 'trial' }, 'seats', 3)).toBe(10);
    // Review #3: seats bought during a trial count at once (25 allowed, 26 refused).
    const trial25 = planLimit({ limits: 'BUSINESS', state: 'trial' }, 'seats', 25);
    expect(trial25).toBe(25);
    expect(withinLimit(trial25, 24)).toBe(true);
    expect(withinLimit(trial25, 25)).toBe(false);
    expect(planLimit({ limits: 'BUSINESS', state: 'active' }, 'seats', 25)).toBe(25);
    expect(planLimit({ limits: 'BUSINESS', state: 'grace' }, 'seats', 25)).toBe(25);
    expect(planLimit({ limits: 'FREE', state: 'restricted' }, 'seats', 25)).toBe(PLANS.FREE.seats);
    expect(planLimit({ limits: 'TEAM_LEGACY_FREE', state: 'active' }, 'seats')).toBe(5);
  });

  it('reads every other key straight from the table', () => {
    expect(planLimit({ limits: 'FREE', state: 'active' }, 'requestsPerWorkspace')).toBe(500);
    expect(planLimit({ limits: 'PRO', state: 'active' }, 'workspaces')).toBe(20);
  });

  it('at the limit allowed, limit+1 refused, shrinking always allowed', () => {
    expect(withinLimit(3, 2)).toBe(true);
    expect(withinLimit(3, 3)).toBe(false);
    expect(withinLimit(3, 10, -1)).toBe(true);
    expect(withinLimit(3, 1, 2)).toBe(true);
    expect(withinLimit(3, 1, 3)).toBe(false);
    expect(withinLimit(Number.POSITIVE_INFINITY, 1e9)).toBe(true);
  });
});
