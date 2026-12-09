// F8-02 billing accounts against a fake Stripe client (no network): local
// trial once per account, checkout (price from the plans table, quantity =
// seats, trial_end), webhook re-fetch with newest-fetch-wins, redelivery and
// out-of-order delivery, grace set once and cleared, seats, refresh.
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { prisma, SubscriptionStatus } from '@volt/db';
import { PLANS } from '@volt/shared';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { CompanyService } from '../src/company/company.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { setStripeClientForTests } from '../src/billing/stripe.client';
import { AccountNotifier } from '../src/company/account-notifier';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500 }),
  );

const DAY = 86_400_000;
type RemoteSub = {
  id: string;
  status: string;
  customer: string;
  metadata: Record<string, string>;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  items: { data: { id: string; quantity: number; price: { id: string }; current_period_end: number }[] };
};

describe.skipIf(!dbTestsEnabled())('F8 billing accounts', () => {
  const remote: Record<string, RemoteSub> = {};
  const sessions: Record<string, { id: string; metadata: Record<string, string>; subscription: string; customer: string }> = {};
  const calls: { op: string; args: unknown }[] = [];
  const fake = {
    subscriptions: {
      retrieve: async (id: string) => {
        calls.push({ op: 'subscriptions.retrieve', args: id });
        if (!remote[id]) throw new Error(`no such subscription ${id}`);
        return structuredClone(remote[id]);
      },
      update: async (id: string, p: { items: { id: string; quantity: number }[]; proration_behavior: string }, opts?: unknown) => {
        calls.push({ op: 'subscriptions.update', args: p });
        calls.push({ op: 'subscriptions.update.opts', args: opts });
        if (updateGate) await updateGate;
        remote[id]!.items.data[0]!.quantity = p.items[0]!.quantity;
        return structuredClone(remote[id]);
      },
    },
    checkout: {
      sessions: {
        create: async (p: unknown) => {
          calls.push({ op: 'checkout.create', args: p });
          return { id: 'cs_new', url: 'https://checkout.test/cs_new' };
        },
        retrieve: async (id: string) => structuredClone(sessions[id]),
      },
    },
    billingPortal: {
      sessions: {
        create: async (p: unknown) => {
          calls.push({ op: 'portal.create', args: p });
          return { url: 'https://portal.test/x' };
        },
      },
    },
  };

  const audit = new AuditService();
  const ent = new EntitlementService();
  const companies = new CompanyService(undefined, audit, ent);
  const notified: string[] = [];
  let updateGate: Promise<void> | null = null;
  let billing: AccountBillingService;
  let clock = Date.now();

  type U = { id: string; email: string; name: string };
  let n = 0;
  const mk = async (): Promise<U> => {
    const name = `b${++n}`;
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const remoteSub = (id: string, o: Partial<{ status: string; price: string; quantity: number; acct: [string, string]; customer: string }>) => {
    remote[id] = {
      id,
      status: o.status ?? 'active',
      customer: o.customer ?? 'cus_1',
      metadata: o.acct ? { accountKind: o.acct[0], accountId: o.acct[1] } : {},
      cancel_at_period_end: false,
      trial_end: null,
      items: { data: [{ id: `si_${id}`, quantity: o.quantity ?? 1, price: { id: o.price ?? 'price_by' }, current_period_end: Math.floor((clock + 30 * DAY) / 1000) }] },
    };
  };
  const event = (type: string, object: unknown) => ({ id: `evt_${Math.random()}`, type, data: { object } }) as never;
  const orgSub = (orgId: string) => prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });

  beforeAll(() => {
    Object.assign(process.env, {
      STRIPE_SECRET_KEY: 'sk_test_fake',
      STRIPE_PRICE_PRO_MONTHLY: 'price_pm',
      STRIPE_PRICE_PRO_YEARLY: 'price_py',
      STRIPE_PRICE_BUSINESS_MONTHLY: 'price_bm',
      STRIPE_PRICE_BUSINESS_YEARLY: 'price_by',
      WEB_APP_URL: 'https://volt.test',
    });
    setStripeClientForTests(fake);
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    for (const k of Object.keys(remote)) delete remote[k];
    calls.length = 0;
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
    setStripeClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('personal trial: 7 days, no Stripe call, once per account (second start 409)', async () => {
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

  it('company checkout: Business price by interval, quantity = seats, charged after the local trial; seats below used refused', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    await companies.invite(o.id, org.id, { email: 'p@volt.test' }); // 2 seats used
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 1 }))).toMatchObject({ code: 'SEATS_BELOW_USED', status: 409, extra: { used: 2 } });
    expect(await errOf(billing.checkout(o, 'org', org.id, { plan: 'PRO', interval: 'YEAR' }))).toMatchObject({ code: 'VALIDATION_ERROR' });
    const res = await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'YEAR', seats: 5 });
    expect(res.url).toBe('https://checkout.test/cs_new');
    const args = calls.find((c) => c.op === 'checkout.create')!.args as {
      line_items: { price: string; quantity: number }[];
      subscription_data: { trial_end?: number; metadata: Record<string, string> };
      success_url: string;
    };
    expect(args.line_items).toEqual([{ price: 'price_by', quantity: 5 }]);
    expect(args.subscription_data.metadata).toEqual({ accountKind: 'org', accountId: org.id });
    const trialEnd = (await orgSub(org.id)).trialEndsAt!;
    expect(args.subscription_data.trial_end).toBe(Math.floor(trialEnd.getTime() / 1000));
    expect(args.success_url).toContain('https://volt.test/account/billing/?checkout=success');
    expect((await audit.listOrg(org.id)).entries.map((e) => e.action)).toContain('BILLING_CHECKOUT_STARTED');
  });

  it('checkout less than 48 h before the trial ends charges at once (no trial_end)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    clock += 6 * DAY; // 1 day left
    await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'MONTH' });
    const args = calls.find((c) => c.op === 'checkout.create')!.args as { subscription_data: { trial_end?: number }; line_items: { price: string }[] };
    expect(args.subscription_data.trial_end).toBeUndefined();
    expect(args.line_items[0]!.price).toBe('price_bm');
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

  it('webhook: plan and interval from the price id, payload ignored, redelivery harmless', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', price: 'price_by', quantity: 7, acct: ['org', org.id] });
    // The event payload claims something else; only the fetched state counts.
    const ev = event('customer.subscription.updated', { id: 'sub_1', status: 'canceled', metadata: { plan: 'FREE' } });
    await billing.handleEvent(ev);
    const s1 = await orgSub(org.id);
    expect(s1).toMatchObject({ plan: 'BUSINESS', interval: 'YEAR', status: 'ACTIVE', seats: 7, stripeSubscriptionId: 'sub_1', stripeCustomerId: 'cus_1', graceUntil: null });
    expect(notified).toEqual([`org:${org.id}`]);
    const stateChanges = async () => (await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'PLAN_STATE_CHANGED' } }));
    expect(await stateChanges()).toBe(1);

    clock += 1000;
    await billing.handleEvent(ev); // redelivery
    const s2 = await orgSub(org.id);
    expect({ ...s2, stripeSyncedAt: null, updatedAt: null }).toEqual({ ...s1, stripeSyncedAt: null, updatedAt: null });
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
    remoteSub('sub_new', { status: 'active', price: 'price_pm', acct: ['user', u.id] });
    remoteSub('sub_old', { status: 'canceled', price: 'price_pm', acct: ['user', u.id] });
    await billing.syncSubscription('sub_new', null);
    clock += 1000;
    await billing.handleEvent(event('customer.subscription.deleted', { id: 'sub_old', metadata: remote.sub_old!.metadata }));
    expect(await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({
      stripeSubscriptionId: 'sub_new',
      status: 'ACTIVE',
      plan: 'PRO',
      interval: 'MONTH',
      seats: 1,
    });
  });

  it('unknown price: plan kept; pre-phase-8 checkout (metadata.teamId) bills the team\'s company', async () => {
    const o = await mk();
    const team = await companies.createTeamForCaller(o.id, 'Legacy');
    remoteSub('sub_legacy', { status: 'active', price: 'price_pm' });
    remote.sub_legacy!.metadata = { teamId: team.id };
    await billing.handleEvent(event('customer.subscription.updated', { id: 'sub_legacy', metadata: { teamId: team.id } }));
    expect(await orgSub(team.organizationId!)).toMatchObject({ plan: 'TEAM_LEGACY_PRO', stripeSubscriptionId: 'sub_legacy' });

    remote.sub_legacy!.items.data[0]!.price.id = 'price_unknown';
    clock += 1000;
    await billing.syncSubscription('sub_legacy', null);
    expect((await orgSub(team.organizationId!)).plan).toBe('TEAM_LEGACY_PRO');
  });

  it('seats: below used refused before Stripe; growth invoiced prorated at once; audited', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', quantity: 3, acct: ['org', org.id] });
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
    expect(calls.find((c) => c.op === 'subscriptions.update')!.args).toMatchObject({ items: [{ id: 'si_sub_1', quantity: 4 }], proration_behavior: 'always_invoice' });
    expect(st.seats).toBe(4);
    await companies.invite(o.id, org.id, { email: 'c@volt.test' });
    expect((await audit.listOrg(org.id)).entries.map((e) => e.action)).toContain('SEATS_CHANGED');
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 4); // unchanged: no Stripe update
    expect(calls.filter((c) => c.op === 'subscriptions.update')).toHaveLength(1);
  });

  it('refresh: own Checkout session syncs at once; another account\'s session 404; rate-limited', async () => {
    const u = await mk();
    const other = await mk();
    remoteSub('sub_u', { status: 'active', price: 'price_py', acct: ['user', u.id] });
    sessions.cs_u = { id: 'cs_u', metadata: { accountKind: 'user', accountId: u.id }, subscription: 'sub_u', customer: 'cus_1' };
    expect(await errOf(billing.refresh(other.id, 'user', 'me', 'cs_u'))).toMatchObject({ status: 404 });
    const st = await billing.refresh(u.id, 'user', 'me', 'cs_u');
    expect(st).toMatchObject({ plan: 'PRO', state: 'active', interval: 'YEAR' });
    for (let i = 0; i < 4; i++) await billing.refresh(u.id, 'user', 'me');
    expect(await errOf(billing.refresh(u.id, 'user', 'me'))).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('portal needs a Stripe customer; returns to the web billing page', async () => {
    const u = await mk();
    expect(await errOf(billing.portal(u.id, 'user', 'me'))).toMatchObject({ code: 'NO_STRIPE_CUSTOMER', status: 404 });
    remoteSub('sub_u', { status: 'active', price: 'price_pm', acct: ['user', u.id] });
    await billing.syncSubscription('sub_u', null);
    expect(await billing.portal(u.id, 'user', 'me')).toEqual({ url: 'https://portal.test/x' });
    expect(calls.find((c) => c.op === 'portal.create')!.args).toMatchObject({ customer: 'cus_1', return_url: 'https://volt.test/account/billing/' });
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
    await billing.handleEvent(event('customer.subscription.updated', { id: 'sub_i', metadata: remote.sub_i!.metadata }));
    const after = await orgSub(org.id);
    expect(after).toMatchObject({ plan: before.plan, status: before.status, stripeSubscriptionId: null, stripeCustomerId: null, graceUntil: null });
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('trial');
    expect(notified).toHaveLength(0);
    // Payment goes through later: written as usual.
    clock += 1000;
    remote.sub_i!.status = 'active';
    expect(await billing.syncSubscription('sub_i', null)).toBe(true);
    expect(await orgSub(org.id)).toMatchObject({ status: 'ACTIVE', stripeSubscriptionId: 'sub_i' });
  });

  it('deviation 2: seats response says when the change takes effect (decrease: cap now, bill at renewal, no refund)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', quantity: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    const renewal = (await orgSub(org.id)).currentPeriodEnd!;
    clock += 1000;
    const down = await billing.setSeats(o.id, 'org', org.id, 2);
    expect(calls.find((c) => c.op === 'subscriptions.update')!.args).toMatchObject({ proration_behavior: 'none' });
    expect(down.seatChange).toEqual({ from: 5, to: 2, seatsAdded: null, seatsReleased: 'now', billedFrom: renewal.toISOString(), refund: false });
    expect(down.seatsInUse).toEqual({ used: 1, max: 2 }); // cap lowered now
    clock += 1000;
    const up = await billing.setSeats(o.id, 'org', org.id, 3);
    expect(up.seatChange).toMatchObject({ from: 2, to: 3, seatsAdded: 'now', billedFrom: 'now', refund: false });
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
    remoteSub('sub_1', { status: 'active', quantity: 12, acct: ['org', orgId] });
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
      data: { plan: 'TEAM_LEGACY_FREE', status: 'ACTIVE', stripeSubscriptionId: null, stripeCustomerId: null, graceUntil: null, trialEndsAt: null },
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
    // Bought during the local trial: Stripe trialing until the local trial end.
    const trialEnd = (await orgSub(org.id)).trialEndsAt!;
    remoteSub('sub_t', { status: 'trialing', quantity: 4, acct: ['org', org.id] });
    remote.sub_t!.trial_end = Math.floor(trialEnd.getTime() / 1000);
    remote.sub_t!.items.data[0]!.current_period_end = remote.sub_t!.trial_end;
    await billing.syncSubscription('sub_t', null);
    expect((await orgSub(org.id)).everPaidAt).toBeNull();
    // Trial ends, the first charge is declined: Stripe still advances the period.
    clock = trialEnd.getTime() + 1000;
    remote.sub_t!.status = 'past_due';
    remote.sub_t!.items.data[0]!.current_period_end = Math.floor((trialEnd.getTime() + 30 * DAY) / 1000);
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
  it('second review should-fix 3: seat change bounded (one in flight per company, 10 s Stripe timeout, no retries, idempotency key)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', quantity: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    clock += 1000;
    let release!: () => void;
    updateGate = new Promise((r) => (release = r));
    const first = billing.setSeats(o.id, 'org', org.id, 6);
    while (!calls.some((c) => c.op === 'subscriptions.update')) await new Promise((r) => setTimeout(r, 5));
    // A second request while the first holds the lock: refused before a transaction opens.
    expect(await errOf(billing.setSeats(o.id, 'org', org.id, 7))).toMatchObject({ code: 'RATE_LIMITED', status: 409 });
    release();
    updateGate = null;
    await first;
    const opts = calls.find((c) => c.op === 'subscriptions.update.opts')!.args as { timeout: number; maxNetworkRetries: number; idempotencyKey: string };
    expect(opts).toMatchObject({ timeout: 10_000, maxNetworkRetries: 0 });
    expect(opts.idempotencyKey).toMatch(new RegExp(`^seats:${org.id}:5->6:\\d+$`));
    expect(calls.filter((c) => c.op === 'subscriptions.update')).toHaveLength(1);
    // Free again after it finished.
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 7);
    expect((await orgSub(org.id)).seats).toBe(7);
  });
  it('QA D8: first fetched state already lapsed: no trial on the Stripe subscription -> everPaidAt set (read-only after grace); after a trial -> stays NULL', async () => {
    const u = await mk();
    remoteSub('sub_l', { status: 'past_due', price: 'price_pm', acct: ['user', u.id] });
    await billing.syncSubscription('sub_l', null);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).everPaidAt?.getTime()).toBe(clock);
    const v = await mk();
    remoteSub('sub_c', { status: 'canceled', price: 'price_pm', acct: ['user', v.id] });
    await billing.syncSubscription('sub_c', null);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { userId: v.id } });
    expect(row.everPaidAt).not.toBeNull();
    clock += 30 * DAY;
    expect(ent.account('user', v.id, row, new Date(clock)).eff).toMatchObject({ state: 'restricted', readOnlyOverflow: true });
    // Lapsed after a Stripe trial (declined first charge): not proof of payment.
    const w = await mk();
    remoteSub('sub_t', { status: 'past_due', price: 'price_pm', acct: ['user', w.id] });
    remote.sub_t!.trial_end = Math.floor((clock - DAY) / 1000);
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
        stripeSubscriptionId: 'sub_paid',
        stripeCustomerId: 'cus_paid',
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
