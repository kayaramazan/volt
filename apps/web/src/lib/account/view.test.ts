import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { checkoutState, priceFor, showCheckout, subscriptionBlocksDelete } from './billing';
import {
  accountBanner,
  billingPeriodLabel,
  seatOverflow,
  summaryFromOverview,
  auditText,
  auditType,
  canDeleteTeam,
  canOpen,
  canRemoveMember,
  errorMessage,
  isForbidden,
  isNearLimit,
  navFor,
  pageFromPath,
  permissions,
  planBadge,
  planLine,
  planLimitText,
  seatChangeConfirm,
  seatChangeResult,
  seatLimitAdvice,
  SEAT_DECREASE_TERMS,
} from './view';

const err = (status: number, code: string, extra: Record<string, unknown> = {}, details?: unknown) =>
  new ApiError(status, code, 'server text', details, extra);

describe('who sees what (F8-ui B1)', () => {
  it('nav per role', () => {
    const labels = (r: Parameters<typeof navFor>[0]) => navFor(r).map((n) => n.label);
    expect(labels('OWNER')).toEqual(['Overview', 'Members', 'Teams', 'Billing', 'Settings']);
    expect(labels('ADMIN')).toEqual(['Overview', 'Members', 'Teams', 'Billing', 'Settings']);
    expect(labels('MEMBER')).toEqual(['Overview', 'Teams']);
    expect(labels(null)).toEqual(['Overview', 'Billing']);
  });

  it('direct URLs to hidden pages are denied', () => {
    expect(canOpen('members', 'MEMBER')).toBe(false);
    expect(canOpen('billing', 'MEMBER')).toBe(false);
    expect(canOpen('settings', 'MEMBER')).toBe(false);
    expect(canOpen('members', null)).toBe(false);
    expect(canOpen('settings', null)).toBe(false);
    expect(canOpen('billing', null)).toBe(true);
    expect(canOpen('settings', 'ADMIN')).toBe(true);
  });

  it('maps paths to pages', () => {
    expect(pageFromPath('/account/')).toBe('overview');
    expect(pageFromPath('/account/members/')).toBe('members');
    expect(pageFromPath('/account/billing/')).toBe('billing');
    expect(pageFromPath('/account/new-company/')).toBeNull();
  });

  it('owner, admin and member rights', () => {
    const o = permissions('OWNER');
    const a = permissions('ADMIN');
    const m = permissions('MEMBER');
    expect(o).toMatchObject({ manageBilling: true, renameCompany: true, transferOwnership: true, deleteCompany: true, leave: false });
    expect(a).toMatchObject({ manageBilling: false, readBilling: true, invite: true, auditLog: true, deleteCompany: false, leave: true });
    expect(m).toMatchObject({ readBilling: false, invite: false, auditLog: false, createTeam: false, seeUsage: false, leave: true });
    expect(permissions(null).leave).toBe(false);
  });

  it('team delete: company owner or that team owner only (not a company admin)', () => {
    expect(canDeleteTeam('OWNER', null)).toBe(true);
    expect(canDeleteTeam('ADMIN', 'EDITOR')).toBe(false);
    expect(canDeleteTeam('ADMIN', null)).toBe(false);
    expect(canDeleteTeam('ADMIN', 'OWNER')).toBe(true);
    expect(canDeleteTeam('MEMBER', 'OWNER')).toBe(true);
  });

  it('member removal never offers the owner or yourself', () => {
    expect(canRemoveMember('ADMIN', { role: 'OWNER', userId: 'o' }, 'me')).toBe(false);
    expect(canRemoveMember('ADMIN', { role: 'MEMBER', userId: 'me' }, 'me')).toBe(false);
    expect(canRemoveMember('ADMIN', { role: null, userId: 'g' }, 'me')).toBe(true);
    expect(canRemoveMember('MEMBER', { role: 'MEMBER', userId: 'x' }, 'me')).toBe(false);
  });
});

describe('seat changes', () => {
  it('decrease uses the agreed terms', () => {
    const c = seatChangeConfirm(20, 17, '2027-01-10T00:00:00.000Z');
    expect(c.title).toBe('Remove 3 seats?');
    expect(c.body.startsWith(SEAT_DECREASE_TERMS)).toBe(true);
    expect(SEAT_DECREASE_TERMS).toBe('Seats are released now; your bill drops at renewal; no refund.');
    expect(c.body).toContain('Jan 10, 2027');
    expect(c.confirm).toBe('Remove seats');
    expect(seatChangeConfirm(2, 1, null)).toMatchObject({ title: 'Remove 1 seat?', confirm: 'Remove seat' });
  });

  it('increase says it is charged now, prorated', () => {
    const c = seatChangeConfirm(10, 12, null);
    expect(c.title).toBe('Add 2 seats?');
    expect(c.body).toContain('prorated');
    expect(c.confirm).toBe('Add seats');
  });

  it('result toast follows the server seatChange', () => {
    expect(seatChangeResult({ from: 20, to: 17, seatsReleased: 'now', billedFrom: '2027-01-10T00:00:00.000Z' })).toBe(
      'You now have 17 seats. Your bill drops at renewal on Jan 10, 2027; no refund.',
    );
    expect(seatChangeResult({ from: 10, to: 12, seatsReleased: null, billedFrom: 'now' })).toContain('prorated');
    expect(seatChangeResult({ from: 3, to: 3, seatsReleased: null, billedFrom: null })).toBe('Seats unchanged.');
  });

  it('seat 402 advice: owner to Billing, others ask the owner', () => {
    expect(seatLimitAdvice('OWNER')).toEqual({ text: 'Add seats in Billing.', billingLink: true });
    expect(seatLimitAdvice('ADMIN')).toEqual({ text: 'Ask the company owner to add seats.', billingLink: false });
    expect(planLimitText({ limit: 'seats', max: 10, used: 10, plan: 'BUSINESS', upgradable: true })).toBe(
      'Your Business plan allows 10 seats, and 10 are in use.',
    );
  });
});

describe('error copy', () => {
  it('maps the backend 409 cases', () => {
    expect(errorMessage(err(409, 'GUEST_NOT_ALLOWED', { name: 'Ada' }))).toBe(
      "Ada isn't a member of this company, so they can't join its teams. Invite them to the company first.",
    );
    expect(errorMessage(err(409, 'ALREADY_IN_COMPANY', { company: 'Acme' }), 'createCompany')).toBe(
      "You're already in Acme. A person can belong to one company.",
    );
    expect(errorMessage(err(409, 'ALREADY_IN_COMPANY'), 'invite')).toBe('This person is already in your company.');
    expect(errorMessage(err(409, 'INVITE_EXISTS'))).toBe('This address already has an invite.');
    expect(errorMessage(err(409, 'CANNOT_REMOVE_COMPANY_OWNER'), 'leave')).toBe('The owner cannot leave. Transfer ownership first.');
    expect(errorMessage(err(409, 'SUBSCRIPTION_ACTIVE'), 'deleteCompany')).toBe('Cancel the subscription first.');
    expect(errorMessage(err(409, 'SEATS_BELOW_USED', { used: 14 }))).toBe("Seats can't be lower than the 14 in use.");
    expect(errorMessage(err(409, 'COMPANY_ROLE'), 'transfer')).toBe('Ownership can only go to a company admin.');
    expect(errorMessage(err(409, 'CANNOT_REMOVE_LAST_OWNER'))).toBe('A team needs at least one owner.');
  });

  it('sign-in errors and transport', () => {
    expect(errorMessage(err(401, 'INVALID_CREDENTIALS'), 'signin')).toBe('Incorrect email or password.');
    expect(errorMessage(err(429, 'ACCOUNT_LOCKED'), 'signin')).toBe('Too many attempts. Try again in a few minutes.');
    expect(errorMessage(err(429, 'RATE_LIMITED'), 'signin')).toBe('Too many attempts. Try again in a few minutes.');
    expect(errorMessage(err(0, 'NETWORK'))).toBe('You appear to be offline.');
    expect(errorMessage(err(500, 'INTERNAL_ERROR'))).toBe('Something went wrong on our side. Try again.');
    expect(errorMessage(new Error('x'))).toBe('Something went wrong. Try again.');
  });

  it('403/404 of role checks are a denied page, other 403s are not', () => {
    expect(isForbidden(err(403, 'COMPANY_ROLE'))).toBe(true);
    expect(isForbidden(err(404, 'NOT_COMPANY_MEMBER'))).toBe(true);
    expect(isForbidden(err(403, 'PLAN_FEATURE_UNAVAILABLE'))).toBe(false);
  });
});

describe('seat overflow', () => {
  it('only when more people than seats', () => {
    expect(seatOverflow(3, 1)).toBe(
      "3 people, but your plan includes 1 seat. Nobody is removed; you can't add anyone until you choose a plan or buy seats.",
    );
    expect(seatOverflow(12, 10)).toContain('12 people, but your plan includes 10 seats.');
    expect(seatOverflow(1, 1)).toBeNull();
    expect(seatOverflow(0, 1)).toBeNull();
    expect(seatOverflow(5, null)).toBeNull();
  });
});

describe('plan state', () => {
  it('badges carry text', () => {
    expect(planBadge({ plan: 'BUSINESS', state: 'trial' }).label).toBe('Trial');
    expect(planBadge({ plan: 'BUSINESS', state: 'grace' }).label).toBe('Past due');
    expect(planBadge({ plan: 'BUSINESS', state: 'restricted' }).label).toBe('Read-only');
    expect(planBadge({ plan: 'PRO', state: 'active', cancelAtPeriodEnd: true, endsAt: '2027-02-01T00:00:00Z' }).label).toBe(
      'Cancels on Feb 1, 2027',
    );
    expect(planBadge({ plan: 'FREE', state: 'active' }).label).toBe('Free');
  });

  it('never-paid restricted blocks growth only (M1); missing field keeps read-only', () => {
    const base = { state: 'restricted' as const, graceUntil: null, trialEndsAt: null };
    expect(planBadge({ plan: 'BUSINESS', ...base, readOnlyOverflow: false })).toEqual({ label: 'Plan ended', tone: 'warning' });
    expect(planBadge({ plan: 'BUSINESS', ...base, readOnlyOverflow: true }).label).toBe('Read-only');
    const owner = accountBanner({ ...base, readOnlyOverflow: false }, 'OWNER')!;
    expect(owner.text).not.toMatch(/read-only/i);
    expect(owner.text).toContain('adding members, teams or workspaces is blocked');
    expect(owner.action).toBe('choose-plan');
    expect(accountBanner({ ...base, readOnlyOverflow: false }, 'MEMBER')).toMatchObject({
      action: null,
      note: 'Ask the company owner to choose a plan.',
    });
    expect(accountBanner({ ...base, readOnlyOverflow: false }, null)!.text).toMatch(/^Your plan has ended/);
    expect(accountBanner({ ...base, readOnlyOverflow: true }, 'OWNER')).toMatchObject({ action: 'renew' });
    expect(accountBanner(base, 'OWNER')!.text).toBe('Your company is read-only. Renew to edit again. Nothing is deleted.');
  });

  it('member overview (no billing) follows the same rules (M1)', () => {
    const o = {
      plan: 'BUSINESS' as const,
      state: 'restricted' as const,
      graceUntil: '2026-11-17T00:00:00Z',
      trialEndsAt: '2026-11-03T00:00:00Z',
      endsAt: null,
      readOnlyOverflow: false,
      everPaid: false,
    };
    const ref = { readOnlyOverflow: false, everPaid: false, hasCustomer: false };
    const s = summaryFromOverview(o, ref);
    expect(planBadge(s)).toEqual({ label: 'Plan ended', tone: 'warning' });
    expect(planLine(s)).not.toMatch(/read-only/i);
    expect(accountBanner({ ...o, ...ref }, 'MEMBER')!.text).not.toMatch(/read-only/i);
    // Older server without the field on /orgs/:id: the /me/account ref decides.
    const { readOnlyOverflow: _r, everPaid: _e, ...old } = o;
    expect(planBadge(summaryFromOverview(old, ref)).label).toBe('Plan ended');
    // Paid and lapsed stays read-only.
    expect(planBadge(summaryFromOverview({ ...o, readOnlyOverflow: true, everPaid: true }, null)).label).toBe('Read-only');
    // No hasCustomer known: grace keeps the date rule.
    const g = summaryFromOverview({ ...o, state: 'grace', graceUntil: '2026-12-17T00:00:00Z', trialEndsAt: null }, null);
    expect(planBadge(g).label).toBe('Past due');
  });

  it('expired never-paid trial is not a failed payment (M2)', () => {
    // Dates that would read as a failed payment by the old heuristic.
    const grace = { state: 'grace' as const, graceUntil: '2026-12-17T00:00:00Z', trialEndsAt: null };
    const ended = accountBanner({ ...grace, hasCustomer: false, everPaid: false }, 'OWNER')!;
    expect(ended.text).toMatch(/^Your trial has ended/);
    expect(ended.text).not.toMatch(/read-only/i);
    expect(ended.action).toBe('choose-plan');
    expect(planBadge({ plan: 'BUSINESS', ...grace, hasCustomer: false }).label).toBe('Trial ended');
    // A real past_due with a customer keeps the payment copy, whatever the dates say.
    const paid = { state: 'grace' as const, trialEndsAt: '2026-12-03T00:00:00Z', graceUntil: '2026-12-17T00:00:00Z' };
    expect(accountBanner({ ...paid, hasCustomer: true }, 'OWNER')).toMatchObject({ action: 'update-payment' });
    expect(planBadge({ plan: 'BUSINESS', ...paid, hasCustomer: true }).label).toBe('Past due');
  });

  it('grace banner per role, trial-ended grace told apart', () => {
    const failed = { state: 'grace' as const, graceUntil: '2026-12-17T00:00:00Z', trialEndsAt: null };
    expect(accountBanner(failed, 'OWNER')).toMatchObject({ action: 'update-payment', note: null });
    expect(accountBanner(failed, 'OWNER')!.text).toContain('Payment failed. Update your payment method by Dec 17, 2026');
    expect(accountBanner(failed, 'MEMBER')).toMatchObject({ action: null, note: 'Ask the company owner to update the payment method.' });
    const trialEnded = { state: 'grace' as const, trialEndsAt: '2026-12-03T00:00:00Z', graceUntil: '2026-12-17T00:00:00Z' };
    expect(accountBanner(trialEnded, 'OWNER')!.text).toContain('Your trial has ended');
    expect(accountBanner({ state: 'restricted', graceUntil: null, trialEndsAt: null }, 'ADMIN')).toMatchObject({
      text: 'Your company is read-only. Renew to edit again. Nothing is deleted.',
      action: null,
    });
    expect(accountBanner({ state: 'active', graceUntil: null, trialEndsAt: null }, 'OWNER')).toBeNull();
  });

  it('near-limit at 90%', () => {
    expect(isNearLimit(18_412, 20_000)).toBe(true);
    expect(isNearLimit(17_000, 20_000)).toBe(false);
    expect(isNearLimit(5, null)).toBe(false);
  });
});

describe('billing rules', () => {
  const base = { interval: null, state: 'active', plan: 'FREE', hasCustomer: false, cancelAtPeriodEnd: false } as const;

  it('checkout card only without a live subscription', () => {
    expect(showCheckout(base)).toBe(true);
    expect(showCheckout({ ...base, plan: 'BUSINESS', state: 'trial' })).toBe(true);
    expect(showCheckout({ ...base, plan: 'BUSINESS', interval: 'YEAR' })).toBe(false);
    expect(showCheckout({ ...base, plan: 'BUSINESS', interval: 'YEAR', state: 'grace' })).toBe(false);
    expect(showCheckout({ ...base, plan: 'BUSINESS', interval: 'YEAR', state: 'restricted' })).toBe(true);
  });

  it('return page: paid only once the subscription is synced', () => {
    expect(checkoutState({ interval: 'YEAR', state: 'active', plan: 'BUSINESS' })).toBe('paid');
    expect(checkoutState({ interval: null, state: 'trial', plan: 'BUSINESS' })).toBe('processing');
    expect(checkoutState({ interval: 'MONTH', state: 'active', plan: 'FREE' })).toBe('processing');
  });

  it('delete company is pre-disabled only for a certainly live subscription', () => {
    expect(subscriptionBlocksDelete({ ...base, interval: 'YEAR', hasCustomer: true })).toBe(true);
    expect(subscriptionBlocksDelete({ ...base, state: 'trial' })).toBe(false);
    expect(subscriptionBlocksDelete({ ...base, interval: 'YEAR', hasCustomer: true, state: 'restricted' })).toBe(false);
  });

  it('price line comes from the site copy', () => {
    const plans = [
      { id: 'pro', price: { monthly: '$P', yearly: '$PY' }, unit: { monthly: 'per month', yearly: 'per month, billed yearly' } },
      { id: 'business', price: { monthly: '$B', yearly: '$BY' }, unit: { monthly: 'per seat / month', yearly: 'per seat / month, billed yearly' } },
    ];
    expect(priceFor(plans, 'BUSINESS', 'YEAR')).toBe('$BY per seat / month, billed yearly');
    expect(priceFor(plans, 'PRO', 'MONTH')).toBe('$P per month');
    expect(priceFor(plans, 'FREE', 'MONTH')).toBeNull();
    expect(priceFor(plans, 'BUSINESS', null)).toBeNull();
  });
});

describe('audit rows', () => {
  it('readable text and type', () => {
    expect(auditText('COMPANY_MEMBER_INVITED', { email: 'a@b.c', orgRole: 'ADMIN' })).toBe('Invited a@b.c as Admin');
    expect(auditText('SEATS_CHANGED', { from: 15, to: 20 })).toBe('Changed seats from 15 to 20');
    expect(auditText('COMPANY_MEMBER_REMOVED', { revokedInvite: 'x@y.z' })).toBe('Revoked the invite for x@y.z');
    expect(auditText('UNKNOWN_THING', null)).toBe('unknown thing');
    expect(auditType('COMPANY_ROLE_CHANGED')).toBe('Roles');
    expect(auditType('SEATS_CHANGED')).toBe('Billing');
    expect(auditType('TEAM_CREATED')).toBe('Teams');
  });
});

describe('billing period row', () => {
  it('has a value only for a subscription interval; none hides the row', () => {
    expect(billingPeriodLabel('YEAR')).toBe('Yearly');
    expect(billingPeriodLabel('MONTH')).toBe('Monthly');
    expect(billingPeriodLabel(null)).toBeNull();
    expect(billingPeriodLabel(undefined)).toBeNull();
  });
});
