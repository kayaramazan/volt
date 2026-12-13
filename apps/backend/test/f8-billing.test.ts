// F8-02 billing accounts against a fake Polar client (no network): local
// trial once per account, checkout (product from the plans table, seats,
// trial days), webhook re-fetch with newest-fetch-wins, redelivery and
// out-of-order delivery, grace set once and cleared, seats, refresh.
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { prisma, SubscriptionStatus } from '@volt/db';
import { PLANS } from '@volt/shared';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { CompanyService } from '../src/company/company.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { PolarError, setPolarClientForTests } from '../src/billing/polar.client';
import { AccountNotifier } from '../src/company/account-notifier';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';
import { makeFakePolar, polarEvent, POLAR_TEST_ENV } from './fake-polar';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500 }),
  );

const DAY = 86_400_000;
describe.skipIf(!dbTestsEnabled())('F8 billing accounts', () => {
  let clock = Date.now();
  const polar = makeFakePolar(() => clock);
  const { remote, sessions, calls, remoteSub } = polar;
  const fake = polar.client;

  const audit = new AuditService();
  const ent = new EntitlementService();
  const companies = new CompanyService(undefined, audit, ent);
  const notified: string[] = [];
  let billing: AccountBillingService;

  type U = { id: string; email: string; name: string };
  let n = 0;
  const mk = async (): Promise<U> => {
    const name = `b${++n}`;
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const event = polarEvent;
  const orgSub = (orgId: string) => prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });

  beforeAll(() => {
    Object.assign(process.env, { ...POLAR_TEST_ENV, WEB_APP_URL: 'https://volt.test' });
    setPolarClientForTests(fake);
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    polar.reset();
    notified.length = 0;
    clock = Date.now();
    const sink = AccountNotifier.using({
      notifyAccountChanged: async (t) => {
        notified.push('userId' in t ? `user:${t.userId}` : 'organizationId' in t ? `org:${t.organizationId}` : `team:${t.teamId}`);
        return 0;
      },
    });
    billing = new AccountBillingService(companies, ent, audit, sink);
    billing.now = () => new Date(clock);
  });
  afterAll(async () => {
    setPolarClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('personal trial: 7 days, no Polar call, once per account (second start 409)', async () => {
    const u = await mk();
    const st = await billing.startUserTrial(u.id);
    expect(st).toMatchObject({ plan: 'PRO', state: 'trial', canStartTrial: false });
    expect(calls).toHaveLength(0);
    expect(await errOf(billing.startUserTrial(u.id))).toMatchObject({ code: 'TRIAL_ALREADY_USED', status: 409 });
    // Trial over and unpaid: grace (derived), still no second trial.
    clock += 8 * DAY;
    expect((await billing.status(u.id, 'user', 'me')).state).toBe('grace');
    expect(await errOf(billing.startUserTrial(u.id))).toMatchObject({ code: 'TRIAL_ALREADY_USED' });
  });

  it('company checkout: Business product by interval, seats, charged after the local trial; seats below used refused', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    await companies.invite(o.id, org.id, { email: 'p@volt.test' }); // 2 seats used
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 1 }))).toMatchObject({ code: 'SEATS_BELOW_USED', status: 409, extra: { used: 2 } });
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'PRO', interval: 'YEAR' }))).toMatchObject({ code: 'VALIDATION_ERROR' });
    const res = await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 5 });
    expect(res.url).toBe('https://checkout.test/co_new');
    const args = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(args).toMatchObject({
      products: ['prod_by'],
      seats: 5,
      // Polar lets the buyer change the count on its page: never below the 2 seats in use.
      min_seats: 2,
      metadata: { accountKind: 'org', accountId: org.id },
      external_customer_id: `org:${org.id}`,
      customer_email: o.email,
      trial_interval: 'day',
      success_url: 'https://volt.test/account/billing/?checkout=success&session_id={CHECKOUT_ID}',
      return_url: 'https://volt.test/account/billing/?checkout=cancel',
    });
    expect(args).not.toHaveProperty('customer_id');
    expect(args).not.toHaveProperty('allow_trial');
    // Whole days, rounded up: the charge is never before the local trial ends.
    const trialEnd = (await orgSub(org.id)).trialEndsAt!.getTime();
    const days = Math.ceil((trialEnd - clock) / DAY);
    expect([7, 8]).toContain(days);
    expect(args.trial_interval_count).toBe(days);
    expect(res.chargedAt!.getTime()).toBe(clock + days * DAY);
    expect(res.chargedAt!.getTime()).toBeGreaterThanOrEqual(trialEnd);
    expect((await audit.listOrg(org.id)).entries.map((e) => e.action)).toContain('BILLING_CHECKOUT_STARTED');
  });

  it('checkout late in the trial rounds the trial up to whole days (never charged before the local trial ends); after it, charged at once', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    clock += 6 * DAY + 2 * 3_600_000; // about 22 h left
    const res = await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'MONTH' });
    const args = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(args).toMatchObject({ products: ['prod_bm'], seats: 1, min_seats: 1, trial_interval: 'day', trial_interval_count: 1 });
    expect(res.chargedAt!.getTime()).toBe(clock + DAY);
    expect(res.chargedAt!.getTime()).toBeGreaterThanOrEqual((await orgSub(org.id)).trialEndsAt!.getTime());
    // Trial over: no trial at all, and the product's own trial is switched off.
    calls.length = 0;
    clock += 2 * DAY;
    const late = await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'MONTH' });
    const lateArgs = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(lateArgs).toMatchObject({ allow_trial: false });
    expect(lateArgs).not.toHaveProperty('trial_interval');
    expect(late.chargedAt).toBeNull();
  });

  it('personal checkout: Pro product, no seats; a returning account reuses its Polar customer', async () => {
    const u = await mk();
    await billing.checkout(u, 'user', 'me', { plan: 'PRO', interval: 'MONTH' });
    const first = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(first).toMatchObject({ products: ['prod_pm'], external_customer_id: `user:${u.id}`, customer_email: u.email, allow_trial: false });
    expect(first).not.toHaveProperty('seats');
    expect(first).not.toHaveProperty('min_seats');
    await prisma.subscription.create({ data: { userId: u.id, plan: 'PRO', status: SubscriptionStatus.CANCELED, billingSubscriptionId: 'sub_gone', billingCustomerId: 'cus_back' } });
    calls.length = 0;
    await billing.checkout(u, 'user', 'me', { plan: 'PRO', interval: 'YEAR' });
    const again = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(again).toMatchObject({ products: ['prod_py'], customer_id: 'cus_back' });
    expect(again).not.toHaveProperty('external_customer_id');
    expect(again).not.toHaveProperty('customer_email');
  });

  it('billing access: admin reads but cannot buy; member 403; user account is always the caller', async () => {
    const o = await mk();
    const adm = await mk();
    const mem = await mk();
    const org = await companies.create(o.id, 'Acme');
    for (const [u, role] of [[adm, 'ADMIN'], [mem, 'MEMBER']] as const) {
      const inv = await companies.invite(o.id, org.id, { email: u.email, orgRole: role });
      await companies.acceptInvite(u.id, inv.code, u.email);
    }
    expect(await billing.status(adm.id, 'org', org.id)).toMatchObject({ canManage: false, plan: 'BUSINESS', seatsInUse: { used: 3, max: 10 } });
    expect(await errOf(billing.checkout(adm, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR' }))).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    expect(await errOf(billing.portal(adm.id, 'org', org.id))).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    expect(await errOf(billing.status(mem.id, 'org', org.id))).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    expect(await errOf(billing.status(mem.id, 'user', o.id))).toMatchObject({ status: 404 });
  });

  it('webhook: plan and interval from the product id, payload ignored, redelivery harmless', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', product: 'prod_by', seats: 7, acct: ['org', org.id] });
    // The event payload claims something else; only the fetched state counts.
    const ev = event('subscription.updated', { id: 'sub_1', status: 'canceled', product_id: 'prod_pm', seats: 99, metadata: { plan: 'FREE' } });
    await billing.handleEvent(ev);
    const s1 = await orgSub(org.id);
    expect(s1).toMatchObject({ plan: 'BUSINESS', interval: 'YEAR', status: 'ACTIVE', seats: 7, billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1', graceUntil: null });
    expect(notified).toEqual([`org:${org.id}`]);
    const stateChanges = async () => (await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'PLAN_STATE_CHANGED' } }));
    expect(await stateChanges()).toBe(1);

    clock += 1000;
    await billing.handleEvent(ev); // redelivery
    const s2 = await orgSub(org.id);
    expect({ ...s2, billingSyncedAt: null, updatedAt: null }).toEqual({ ...s1, billingSyncedAt: null, updatedAt: null });
    expect(await stateChanges()).toBe(1);
    expect(notified).toHaveLength(1);
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('active');
  });

  it('out-of-order: an older fetch never overwrites a newer one', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', acct: ['org', org.id] });
    const t2 = clock + 10_000;
    clock = t2;
    expect(await billing.syncSubscription('sub_1', null)).toBe(true);
    // A fetch that completed earlier (e.g. a slow handler) arrives late.
    remote.sub_1!.status = 'past_due';
    clock = t2 - 5_000;
    expect(await billing.syncSubscription('sub_1', null)).toBe(false);
    expect((await orgSub(org.id)).status).toBe('ACTIVE');
    // A newer fetch wins.
    clock = t2 + 5_000;
    expect(await billing.syncSubscription('sub_1', null)).toBe(true);
    expect((await orgSub(org.id)).status).toBe('PAST_DUE');
  });

  it('grace: set once when leaving active, kept on later lapsed fetches, cleared on recovery', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'past_due', acct: ['org', org.id] });
    const t1 = clock;
    await billing.syncSubscription('sub_1', null);
    const g1 = (await orgSub(org.id)).graceUntil!;
    expect(g1.getTime()).toBe(t1 + 14 * DAY);
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('grace');

    clock += 3 * DAY;
    remote.sub_1!.status = 'unpaid';
    await billing.syncSubscription('sub_1', null);
    expect((await orgSub(org.id)).graceUntil!.getTime()).toBe(g1.getTime());

    clock += 12 * DAY; // past grace
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('restricted');

    remote.sub_1!.status = 'active';
    await billing.syncSubscription('sub_1', null);
    expect(await orgSub(org.id)).toMatchObject({ status: 'ACTIVE', graceUntil: null });
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('active');
  });

  it('a late event for an old subscription does not replace the live one', async () => {
    const u = await mk();
    remoteSub('sub_new', { status: 'active', product: 'prod_pm', seats: null, acct: ['user', u.id] });
    remoteSub('sub_old', { status: 'canceled', product: 'prod_pm', seats: null, acct: ['user', u.id] });
    await billing.syncSubscription('sub_new', null);
    clock += 1000;
    await billing.handleEvent(event('subscription.revoked', { id: 'sub_old', metadata: remote.sub_old!.metadata }));
    expect(await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({
      billingSubscriptionId: 'sub_new',
      status: 'ACTIVE',
      plan: 'PRO',
      interval: 'MONTH',
      seats: 1,
    });
  });

  it('unknown product: plan kept; checkout and order events re-fetch', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', product: 'prod_bm', seats: 4, acct: ['org', org.id] });
    await billing.handleEvent(event('checkout.updated', { id: 'co_1', status: 'succeeded', subscription_id: 'sub_1', customer_id: 'cus_1', metadata: remote.sub_1!.metadata }));
    expect(await orgSub(org.id)).toMatchObject({ plan: 'BUSINESS', interval: 'MONTH', seats: 4, billingSubscriptionId: 'sub_1', billingProductId: 'prod_bm' });

    remote.sub_1!.product_id = 'prod_unknown';
    clock += 1000;
    // An order event carries no account: the row is found by its subscription id.
    await billing.handleEvent(event('order.paid', { id: 'ord_1', subscription_id: 'sub_1' }));
    expect(await orgSub(org.id)).toMatchObject({ plan: 'BUSINESS', interval: 'MONTH', seats: 4, billingProductId: 'prod_unknown' });
    // Events without a subscription (an open checkout, a one-time order) and unknown events are ignored.
    const before = calls.length;
    await billing.handleEvent(event('checkout.updated', { id: 'co_2', status: 'open', subscription_id: null }));
    await billing.handleEvent(event('order.paid', { id: 'ord_2' }));
    await billing.handleEvent(event('customer.updated', { id: 'cus_1' }));
    expect(calls.length).toBe(before);
  });

  it('a subscription moved to the other kind of product in the Polar portal: a company on the Pro product holds no paid plan, a person on Business keeps Pro', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    for (const email of ['m1@volt.test', 'm2@volt.test']) await companies.invite(o.id, org.id, { email }); // 3 seats used
    remoteSub('sub_1', { status: 'active', product: 'prod_by', seats: 8, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    expect(await orgSub(org.id)).toMatchObject({ plan: 'BUSINESS', interval: 'YEAR', seats: 8 });
    const stateChanges = () => prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'PLAN_STATE_CHANGED' } });
    const audited = await stateChanges();

    // The company switches to the Pro product: cheaper, and not per seat.
    clock += 1000;
    remote.sub_1!.product_id = 'prod_pm';
    remote.sub_1!.seats = null;
    await billing.handleEvent(event('subscription.updated', { id: 'sub_1' }));
    expect(await orgSub(org.id)).toMatchObject({ plan: 'FREE', status: 'ACTIVE', interval: 'MONTH', seats: 1, billingSubscriptionId: 'sub_1', billingProductId: 'prod_pm' });
    // Neither Business nor the pre-company team plan: the Free limits, and it is on record.
    expect(await billing.status(o.id, 'org', org.id)).toMatchObject({ plan: 'FREE', state: 'active', seatsInUse: { used: 3, max: PLANS.FREE.seats } });
    expect(ent.account('org', org.id, await orgSub(org.id), new Date(clock)).eff.limits).toBe('FREE');
    expect(await stateChanges()).toBe(audited + 1);
    // Still one subscription per account: it is changed back in the portal, not by a second checkout.
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR' }))).toMatchObject({ code: 'SUBSCRIPTION_ACTIVE', status: 409 });

    // Back on a Business product: Business again, with the seats Polar reports.
    clock += 1000;
    remote.sub_1!.product_id = 'prod_bm';
    remote.sub_1!.seats = 6;
    await billing.syncSubscription('sub_1', null);
    expect(await orgSub(org.id)).toMatchObject({ plan: 'BUSINESS', interval: 'MONTH', seats: 6 });

    // A person who moves to a Business product pays more than Pro costs and keeps Pro.
    const u = await mk();
    remoteSub('sub_u', { status: 'active', product: 'prod_pm', seats: null, acct: ['user', u.id] });
    await billing.syncSubscription('sub_u', null);
    clock += 1000;
    remote.sub_u!.product_id = 'prod_by';
    remote.sub_u!.seats = 3;
    await billing.syncSubscription('sub_u', null);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({ plan: 'PRO', interval: 'YEAR', seats: 1, status: 'ACTIVE' });
  });

  it('seats: below used refused before Polar; growth invoiced prorated at once; audited', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 3, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    await companies.invite(o.id, org.id, { email: 'a@volt.test' });
    await companies.invite(o.id, org.id, { email: 'b@volt.test' });
    calls.length = 0;
    expect(await errOf(billing.setSeats(o.id, 'org', org.id, 2))).toMatchObject({ code: 'SEATS_BELOW_USED', status: 409, extra: { used: 3 } });
    expect(calls).toHaveLength(0);
    // At the limit: the next invite is refused; after buying one more seat it is allowed.
    expect(await errOf(companies.invite(o.id, org.id, { email: 'c@volt.test' }))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
    clock += 1000;
    const st = await billing.setSeats(o.id, 'org', org.id, 4);
    expect(calls.find((c) => c.op === 'subscriptions.update')!.args).toEqual({ seats: 4, proration_behavior: 'invoice' });
    expect(st.seats).toBe(4);
    await companies.invite(o.id, org.id, { email: 'c@volt.test' });
    expect((await audit.listOrg(org.id)).entries.map((e) => e.action)).toContain('SEATS_CHANGED');
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 4); // unchanged: no Polar update
    expect(calls.filter((c) => c.op === 'subscriptions.update')).toHaveLength(1);
  });

  it('refresh: own checkout syncs at once; another account\'s session 404; rate-limited', async () => {
    const u = await mk();
    const other = await mk();
    remoteSub('sub_u', { status: 'active', product: 'prod_py', seats: null, acct: ['user', u.id] });
    sessions.cs_u = { id: 'cs_u', status: 'succeeded', metadata: { accountKind: 'user', accountId: u.id }, subscription_id: 'sub_u', customer_id: 'cus_1' };
    expect(await errOf(billing.refresh(other.id, 'user', 'me', 'cs_u'))).toMatchObject({ status: 404 });
    const st = await billing.refresh(u.id, 'user', 'me', 'cs_u');
    expect(st).toMatchObject({ plan: 'PRO', state: 'active', interval: 'YEAR' });
    for (let i = 0; i < 4; i++) await billing.refresh(u.id, 'user', 'me');
    expect(await errOf(billing.refresh(u.id, 'user', 'me'))).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('refresh: a succeeded checkout without subscription_id (what Polar sends) finds the account\'s subscription by customer and product', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    const elsewhere = await companies.create((await mk()).id, 'Other');
    // Same Polar customer: an older canceled one, another company's, then ours (newest).
    remoteSub('sub_old', { status: 'canceled', product: 'prod_bm', seats: 3, customer: 'cus_9', acct: ['org', org.id] });
    remoteSub('sub_x', { status: 'active', product: 'prod_by', seats: 4, customer: 'cus_9', acct: ['org', elsewhere.id] });
    remoteSub('sub_new', { status: 'trialing', product: 'prod_by', seats: 10, customer: 'cus_9', acct: ['org', org.id], trialEnd: clock + 7 * DAY });
    sessions.cs_o = { id: 'cs_o', status: 'succeeded', subscription_id: null, customer_id: 'cus_9', product_id: 'prod_by', metadata: { accountKind: 'org', accountId: org.id } };
    const st = await billing.refresh(o.id, 'org', org.id, 'cs_o');
    expect(calls.find((c) => c.op === 'subscriptions.list')!.args).toEqual({ customer_id: 'cus_9' });
    expect(st).toMatchObject({ plan: 'BUSINESS', interval: 'YEAR' });
    expect(await orgSub(org.id)).toMatchObject({ billingSubscriptionId: 'sub_new', billingCustomerId: 'cus_9', seats: 10, status: 'TRIALING' });
  });

  it('refresh: the subscription appears in Polar after the buyer is back; a later refresh (no session) finds it by the account\'s external id', async () => {
    const u = await mk();
    sessions.cs_u = { id: 'cs_u', status: 'confirmed', subscription_id: null, customer_id: 'cus_u', product_id: 'prod_py', metadata: { accountKind: 'user', accountId: u.id } };
    // Back from checkout before Polar made the subscription: nothing to link yet.
    expect(await billing.refresh(u.id, 'user', 'me', 'cs_u')).toMatchObject({ plan: 'FREE', interval: null });
    remoteSub('sub_late', { status: 'trialing', product: 'prod_py', seats: null, customer: 'cus_u', acct: ['user', u.id], trialEnd: clock + 7 * DAY });
    clock += 1000;
    // The page was reloaded: no session id, no linked subscription.
    expect(await billing.refresh(u.id, 'user', 'me')).toMatchObject({ plan: 'PRO', state: 'trial', interval: 'YEAR' });
    expect(calls.filter((c) => c.op === 'subscriptions.list').at(-1)!.args).toEqual({ external_customer_id: `user:${u.id}` });
    expect(await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({ billingSubscriptionId: 'sub_late', billingCustomerId: 'cus_u' });
    // Linked now: later refreshes read that subscription, no search.
    const lists = calls.filter((c) => c.op === 'subscriptions.list').length;
    clock += 1000;
    await billing.refresh(u.id, 'user', 'me');
    expect(calls.filter((c) => c.op === 'subscriptions.list').length).toBe(lists);
  });

  it('portal needs a Polar customer; returns to the web billing page', async () => {
    const u = await mk();
    expect(await errOf(billing.portal(u.id, 'user', 'me'))).toMatchObject({ code: 'NO_STRIPE_CUSTOMER', status: 404 });
    remoteSub('sub_u', { status: 'active', product: 'prod_pm', seats: null, acct: ['user', u.id] });
    await billing.syncSubscription('sub_u', null);
    expect(await billing.portal(u.id, 'user', 'me')).toEqual({ url: 'https://portal.test/x' });
    expect(calls.find((c) => c.op === 'portal.create')!.args).toEqual({ customer_id: 'cus_1', member_id: 'mem_owner_cus_1', return_url: 'https://volt.test/account/billing/' });

    // A company bought a seat-based product: Polar's customer is a team, and its portal session names the owner member.
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_o', { status: 'active', product: 'prod_bm', seats: 2, customer: 'cus_team', acct: ['org', org.id] });
    await billing.syncSubscription('sub_o', null);
    await billing.portal(o.id, 'org', org.id);
    expect(calls.filter((c) => c.op === 'customers.members').at(-1)!.args).toEqual({ customerId: 'cus_team', role: 'owner' });
    expect(calls.filter((c) => c.op === 'portal.create').at(-1)!.args).toEqual({ customer_id: 'cus_team', member_id: 'mem_owner_cus_team', return_url: 'https://volt.test/account/billing/' });
  });

  it('old company with a live subscription cannot start another checkout (409)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 3 }))).toMatchObject({ code: 'SUBSCRIPTION_ACTIVE', status: 409 });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: SubscriptionStatus.CANCELED } });
    await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 3 });
  });
  it('review #6: incomplete / incomplete_expired write nothing (plan, state, ids, grace kept)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    const before = await orgSub(org.id);
    remoteSub('sub_i', { status: 'incomplete', acct: ['org', org.id] });
    expect(await billing.syncSubscription('sub_i', null)).toBe(false);
    clock += 1000;
    remote.sub_i!.status = 'incomplete_expired';
    await billing.handleEvent(event('subscription.updated', { id: 'sub_i', metadata: remote.sub_i!.metadata }));
    const after = await orgSub(org.id);
    expect(after).toMatchObject({ plan: before.plan, status: before.status, billingSubscriptionId: null, billingCustomerId: null, graceUntil: null });
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('trial');
    expect(notified).toHaveLength(0);
    // Payment goes through later: written as usual.
    clock += 1000;
    remote.sub_i!.status = 'active';
    expect(await billing.syncSubscription('sub_i', null)).toBe(true);
    expect(await orgSub(org.id)).toMatchObject({ status: 'ACTIVE', billingSubscriptionId: 'sub_i' });
  });

  it('deviation 2: seats response says when the change takes effect (decrease: cap now, bill at renewal, no refund or credit)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    const renewal = (await orgSub(org.id)).currentPeriodEnd!;
    clock += 1000;
    const down = await billing.setSeats(o.id, 'org', org.id, 2);
    // Scheduled in Polar for the next period: Polar still bills 5 until renewal.
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ seats: 2, proration_behavior: 'next_period' }]);
    expect(remote.sub_1).toMatchObject({ seats: 5, pending_update: { seats: 2 } });
    expect(down.seatChange).toEqual({ from: 5, to: 2, seatsAdded: null, seatsReleased: 'now', billedFrom: renewal.toISOString(), refund: false });
    expect(down.seatsInUse).toEqual({ used: 1, max: 2 }); // cap lowered now
    expect((await orgSub(org.id)).seats).toBe(2);
    // A later webhook for the same subscription keeps the lowered cap.
    clock += 1000;
    await billing.handleEvent(event('subscription.updated', { id: 'sub_1' }));
    expect((await orgSub(org.id)).seats).toBe(2);

    // Up again, still within what is paid for: the scheduled decrease is replaced, nothing is invoiced.
    calls.length = 0;
    clock += 1000;
    const up = await billing.setSeats(o.id, 'org', org.id, 3);
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ seats: 3, proration_behavior: 'next_period' }]);
    expect(up.seatChange).toMatchObject({ from: 2, to: 3, seatsAdded: 'now', billedFrom: 'now', refund: false });
    expect(up.seatsInUse).toEqual({ used: 1, max: 3 });

    // Back to exactly what is paid for: the scheduled change is dropped.
    calls.length = 0;
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 5);
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ pending_update: null }]);
    expect(remote.sub_1).toMatchObject({ seats: 5, pending_update: null });

    // Schedule a decrease, then go above what is paid for: dropped, then the growth is invoiced.
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 4);
    calls.length = 0;
    clock += 1000;
    const more = await billing.setSeats(o.id, 'org', org.id, 8);
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ pending_update: null }, { seats: 8, proration_behavior: 'invoice' }]);
    expect(remote.sub_1).toMatchObject({ seats: 8, pending_update: null });
    expect(more.seatsInUse).toEqual({ used: 1, max: 8 });

    // At renewal Polar applies a scheduled decrease: the cap stays where it already was.
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 6);
    remote.sub_1!.seats = 6;
    remote.sub_1!.pending_update = null;
    clock += 1000;
    await billing.syncSubscription('sub_1', null);
    expect((await orgSub(org.id)).seats).toBe(6);
  });

  it('review #5: old desktop team panel shows PRO/FREE from the effective plan and the company seats', async () => {
    const { BillingService } = await import('../src/billing/billing.service');
    const { TeamService } = await import('../src/team/team.service');
    const legacy = new BillingService(new TeamService(undefined, ent, companies), audit, ent, billing, companies);
    const o = await mk();
    const team = await companies.createTeamForCaller(o.id, 'T');
    const orgId = team.organizationId!;
    // Company trial (Business): PRO, company seat cap.
    expect(await legacy.getStatus(o.id, team.id)).toMatchObject({ plan: 'PRO', usage: { members: 1, maxMembers: 10 } });
    remoteSub('sub_1', { status: 'active', seats: 12, acct: ['org', orgId] });
    await billing.syncSubscription('sub_1', null);
    expect(await legacy.getStatus(o.id, team.id)).toMatchObject({ plan: 'PRO', status: 'ACTIVE', usage: { maxMembers: 12 } });
    // Lapsed past grace: FREE.
    clock += 1000;
    remote.sub_1!.status = 'canceled';
    await billing.syncSubscription('sub_1', null);
    await prisma.subscription.update({ where: { organizationId: orgId }, data: { graceUntil: new Date(Date.now() - DAY) } });
    expect((await legacy.getStatus(o.id, team.id)).plan).toBe('FREE');
    // Migrated free team: FREE with the legacy per-team cap.
    await prisma.subscription.update({
      where: { organizationId: orgId },
      data: { plan: 'TEAM_LEGACY_FREE', status: 'ACTIVE', billingSubscriptionId: null, billingCustomerId: null, graceUntil: null, trialEndsAt: null },
    });
    const free = await legacy.getStatus(o.id, team.id);
    expect(free.plan).toBe('FREE');
    expect(free.usage.maxMembers).toBe(ent.limit(await ent.forTeam(prisma, team.id), 'seats'));
  });

  it('review #8: a pending invite to someone already counted adds no seat', async () => {
    const o = await mk();
    const m = await mk();
    const team = await companies.createTeamForCaller(o.id, 'T');
    const orgId = team.organizationId!;
    const inv = await companies.invite(o.id, orgId, { email: m.email });
    await companies.acceptInvite(m.id, inv.code, m.email);
    expect((await companies.seatUsage(orgId)).used).toBe(2);
    // A team invite to an existing member (upper-cased) is not a new seat.
    await prisma.teamInvite.create({
      data: { teamId: team.id, organizationId: orgId, email: m.email.toUpperCase(), code: 'c-dup', createdBy: o.id, expiresAt: new Date(Date.now() + DAY) },
    });
    expect(await companies.seatUsage(orgId)).toMatchObject({ pendingInvites: 0, used: 2 });
    expect(await companies.teamSeatUsage(prisma, team.id)).toBe(2);
    // A new address still counts.
    await prisma.teamInvite.create({
      data: { teamId: team.id, organizationId: orgId, email: 'new@volt.test', code: 'c-new', createdBy: o.id, expiresAt: new Date(Date.now() + DAY) },
    });
    expect((await companies.seatUsage(orgId)).used).toBe(3);
  });
  it('second review must-fix 1: trial, buy, first charge declined (period advanced) -> after grace still writable, only growth blocked; once paid, lapse is read-only', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    const team = await companies.createTeam(o.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    for (let i = 0; i < 3; i++) await companies.invite(o.id, org.id, { email: `s${i}@volt.test` }); // 4 seats used
    // Bought during the local trial: Polar trialing until the local trial end.
    const trialEnd = (await orgSub(org.id)).trialEndsAt!;
    remoteSub('sub_t', { status: 'trialing', seats: 4, acct: ['org', org.id], trialEnd: trialEnd.getTime(), periodEnd: trialEnd.getTime() });
    await billing.syncSubscription('sub_t', null);
    expect((await orgSub(org.id)).everPaidAt).toBeNull();
    // Trial ends, the first charge is declined: the period still advances.
    clock = trialEnd.getTime() + 1000;
    remote.sub_t!.status = 'past_due';
    remote.sub_t!.current_period_end = new Date(trialEnd.getTime() + 30 * DAY).toISOString();
    await billing.syncSubscription('sub_t', null);
    const lapsed = await orgSub(org.id);
    expect(lapsed).toMatchObject({ status: 'PAST_DUE', everPaidAt: null });
    expect(lapsed.currentPeriodEnd!.getTime()).toBeGreaterThan(trialEnd.getTime());
    // Past the 14-day grace: restricted but never paid.
    clock += 15 * DAY;
    const acct = ent.account('org', org.id, await orgSub(org.id), new Date(clock));
    expect(acct.eff).toMatchObject({ state: 'restricted', readOnlyOverflow: false });
    expect(await ent.canWrite(prisma, acct, ws)).toBe(true);
    expect(() => ent.assertAccountWritable(acct)).not.toThrow();
    expect(() => ent.assert(acct, 'seats', PLANS.FREE.seats, 1)).toThrow(/plan allows/);

    // Contrast: once a charge goes through, a later lapse past grace is read-only.
    remote.sub_t!.status = 'active';
    clock += 1000;
    await billing.syncSubscription('sub_t', null);
    const paidAt = (await orgSub(org.id)).everPaidAt!;
    expect(paidAt.getTime()).toBe(clock);
    remote.sub_t!.status = 'past_due';
    clock += 1000;
    await billing.syncSubscription('sub_t', null);
    expect((await orgSub(org.id)).everPaidAt!.getTime()).toBe(paidAt.getTime()); // never cleared
    clock += 15 * DAY;
    const paid = ent.account('org', org.id, await orgSub(org.id), new Date(clock));
    expect(paid.eff).toMatchObject({ state: 'restricted', readOnlyOverflow: true });
    expect(await ent.canWrite(prisma, paid, ws)).toBe(false);
  });
  it('second review should-fix 3: seat change bounded (one in flight per company, 10 s Polar timeout)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    clock += 1000;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    polar.hooks.beforeUpdate = () => gate;
    const first = billing.setSeats(o.id, 'org', org.id, 6);
    while (!calls.some((c) => c.op === 'subscriptions.update')) await new Promise((r) => setTimeout(r, 5));
    // A second request while the first holds the lock: refused before a transaction opens.
    expect(await errOf(billing.setSeats(o.id, 'org', org.id, 7))).toMatchObject({ code: 'RATE_LIMITED', status: 409 });
    release();
    delete polar.hooks.beforeUpdate;
    await first;
    expect(calls.find((c) => c.op === 'subscriptions.update.opts')!.args).toEqual({ timeoutMs: 10_000 });
    expect(calls.filter((c) => c.op === 'subscriptions.update')).toHaveLength(1);
    // Free again after it finished.
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 7);
    expect((await orgSub(org.id)).seats).toBe(7);
  });
  it('a seat change Polar refuses (402 payment, 403 not active, 409 locked) is SEATS_CHANGE_REFUSED and changes nothing locally', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    for (const [status, reason] of [[402, 'payment'], [403, 'inactive'], [409, 'locked']] as const) {
      clock += 1000;
      polar.hooks.beforeUpdate = () => {
        throw new PolarError('PolarRequestError', status, `Polar PATCH: ${status}`);
      };
      const e = await errOf(billing.setSeats(o.id, 'org', org.id, 6));
      expect(e).toMatchObject({ code: 'SEATS_CHANGE_REFUSED', status: 409, extra: { reason } });
      expect((await orgSub(org.id)).seats).toBe(5);
    }
    // Other failures keep their own handling.
    polar.hooks.beforeUpdate = () => {
      throw new PolarError('PolarAPIError', 502, 'Polar PATCH: 502');
    };
    expect(await errOf(billing.setSeats(o.id, 'org', org.id, 6))).toMatchObject({ code: 'Polar PATCH: 502', status: 500 });
    delete polar.hooks.beforeUpdate;
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 6);
    expect((await orgSub(org.id)).seats).toBe(6);
  });
  it('QA D8: first fetched state already lapsed: no trial on the Polar subscription -> everPaidAt set (read-only after grace); after a trial -> stays NULL', async () => {
    const u = await mk();
    remoteSub('sub_l', { status: 'past_due', product: 'prod_pm', seats: null, acct: ['user', u.id] });
    await billing.syncSubscription('sub_l', null);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).everPaidAt?.getTime()).toBe(clock);
    const v = await mk();
    remoteSub('sub_c', { status: 'canceled', product: 'prod_pm', seats: null, acct: ['user', v.id] });
    await billing.syncSubscription('sub_c', null);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { userId: v.id } });
    expect(row.everPaidAt).not.toBeNull();
    clock += 30 * DAY;
    expect(ent.account('user', v.id, row, new Date(clock)).eff).toMatchObject({ state: 'restricted', readOnlyOverflow: true });
    // Lapsed after a trial (declined first charge): not proof of payment.
    const w = await mk();
    remoteSub('sub_t', { status: 'past_due', product: 'prod_pm', seats: null, acct: ['user', w.id], trialEnd: clock - DAY });
    await billing.syncSubscription('sub_t', null);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { userId: w.id } })).everPaidAt).toBeNull();
  });
  it('8b M1: billing status exposes readOnlyOverflow and everPaid (never paid restricted: false/false; paid lapsed: true/true)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Never');
    // Local trial over, past grace, never paid.
    clock += 30 * DAY;
    expect(await billing.status(o.id, 'org', org.id)).toMatchObject({ state: 'restricted', readOnlyOverflow: false, everPaid: false });
    const p = await mk();
    const paidOrg = await companies.create(p.id, 'Paid');
    await prisma.subscription.update({
      where: { organizationId: paidOrg.id },
      data: {
        plan: 'BUSINESS',
        status: SubscriptionStatus.CANCELED,
        trialEndsAt: null,
        billingSubscriptionId: 'sub_paid',
        billingCustomerId: 'cus_paid',
        everPaidAt: new Date(clock - 60 * DAY),
        graceUntil: new Date(clock - DAY),
      },
    });
    expect(await billing.status(p.id, 'org', paidOrg.id)).toMatchObject({ state: 'restricted', readOnlyOverflow: true, everPaid: true });
    // Same fields on the company overview summary.
    const ov = (await companies.overview(p.id, paidOrg.id)) as Record<string, unknown>;
    expect(JSON.stringify(ov)).toContain('"everPaid":true');
    expect((await companies.account({ id: p.id, email: 'p@volt.test', name: 'p' })).company).toMatchObject({ everPaid: true, hasCustomer: true });
    expect(typeof (await companies.account({ id: p.id, email: 'p@volt.test', name: 'p' })).company!.readOnlyOverflow).toBe('boolean');
  });
});
