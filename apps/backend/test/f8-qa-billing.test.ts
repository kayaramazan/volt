// F8a functional QA: billing state machine and plan limits, looking for holes
// the developers' tests do not cover. Fake Polar (no network). DB-backed.
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, OrgRole, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { PLANS, PLAN_GRACE_DAYS, PLAN_TRIAL_DAYS, effectivePlan, type PlanLimitKey, type PlanTierName, type SyncChange } from '@volt/shared';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { CompanyService } from '../src/company/company.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { setPolarClientForTests } from '../src/billing/polar.client';
import { AccountNotifier } from '../src/company/account-notifier';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';
import { makeFakePolar, polarEvent, POLAR_TEST_ENV } from './fake-polar';

const DAY = 86_400_000;
const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F8 QA: billing state machine, seats, plan limits', () => {
  let clock = Date.now();
  const polar = makeFakePolar(() => clock);
  const { remote, calls } = polar;
  /** Per-get artificial delay, to reorder responses: the snapshot is taken
   *  when the call starts, the response arrives after the delay. */
  let retrieveDelay: (id: string, n: number) => number = () => 0;
  let retrieveCount = 0;
  const fake = {
    ...polar.client,
    subscriptions: {
      ...polar.client.subscriptions,
      get: async (id: string) => {
        const snapshot = await polar.client.subscriptions.get(id);
        const d = retrieveDelay(id, ++retrieveCount);
        if (d) await new Promise((r) => setTimeout(r, d));
        return snapshot;
      },
    },
  };

  const audit = new AuditService();
  const ent = new EntitlementService();
  const companies = new CompanyService(undefined, audit, ent);
  const streams = new SyncStreamService();
  const sync = new SyncService(streams, ent);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled(), ent, companies), ent);
  let billing: AccountBillingService;

  type U = { id: string; email: string; name: string };
  let n = 0;
  const mk = async (): Promise<U> => {
    const name = `bq${++n}`;
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const remoteSub = (
    id: string,
    o: Partial<{ status: string; product: string; seats: number; acct: [string, string]; cancelAtPeriodEnd: boolean; trialEnd: number | null; periodEnd: number }>,
  ) => {
    const r = polar.remoteSub(id, { status: o.status, product: o.product, seats: o.seats, acct: o.acct, trialEnd: o.trialEnd, periodEnd: o.periodEnd });
    r.cancel_at_period_end = o.cancelAtPeriodEnd ?? false;
  };
  const orgSub = (orgId: string) => prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });
  const status = (u: U, orgId: string) => billing.status(u.id, 'org', orgId);
  const envUp = (): SyncChange => ({ op: 'upsert', table: 'environment', rowId: randomUUID(), data: { id: randomUUID(), name: 'e' } });
  const pushTo = async (userId: string, wsId: string, changes: SyncChange[], refusals = true) => {
    const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    return sync.push(userId, wsId, rev, changes, { refusals });
  };
  const companyWithTeamWs = async (owner: U) => {
    const org = await companies.create(owner.id, 'Acme');
    const team = await companies.createTeam(owner.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    return { org, team, ws };
  };

  beforeAll(() => {
    Object.assign(process.env, { ...POLAR_TEST_ENV, WEB_APP_URL: 'https://volt.test' });
    setPolarClientForTests(fake);
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations RESTART IDENTITY CASCADE');
    polar.reset();
    retrieveDelay = () => 0;
    retrieveCount = 0;
    clock = Date.now();
    billing = new AccountBillingService(companies, ent, audit, AccountNotifier.using({ notifyAccountChanged: async () => 0 }));
    billing.now = () => new Date(clock);
  });
  afterAll(async () => {
    setPolarClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  // ───────────── (4) trial ─────────────
  it('company trial: 7 days to the second, 10 seats, no card; a later webhook-less state never restarts it', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    const s = await orgSub(org.id);
    expect(s.trialEndsAt!.getTime() - s.trialUsedAt!.getTime()).toBe(PLAN_TRIAL_DAYS * DAY);
    expect(s).toMatchObject({ plan: 'BUSINESS', status: 'TRIALING', billingCustomerId: null, billingSubscriptionId: null });
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBe(10);
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBe(PLANS.BUSINESS.trialSeats);
    // No endpoint can restart a company trial.
    expect((await errOf(billing.startUserTrial(o.id)))).toBeNull(); // the person's own PRO trial is separate
    expect((await orgSub(org.id)).trialEndsAt!.getTime()).toBe(s.trialEndsAt!.getTime());
  });

  it('personal trial: two parallel starts, exactly one wins; trial cannot be restarted after it ended or after a paid period', async () => {
    const u = await mk();
    const res = await Promise.allSettled([billing.startUserTrial(u.id), billing.startUserTrial(u.id), billing.startUserTrial(u.id)]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.subscription.count({ where: { userId: u.id } })).toBe(1);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } });
    expect(sub.trialEndsAt!.getTime() - sub.trialUsedAt!.getTime()).toBe(7 * DAY);
    // Paid, cancelled: the trial flag survives, still no second trial.
    await prisma.subscription.update({ where: { id: sub.id }, data: { billingSubscriptionId: 'sub_p', billingCustomerId: 'c', status: SubscriptionStatus.CANCELED } });
    expect((await errOf(billing.startUserTrial(u.id)))?.code).toBe('TRIAL_ALREADY_USED');
  });

  it('personal trial boundaries: trial until the exact end, grace for exactly 14 days, then restricted; never read-only for a never-paid trial', async () => {
    const t0 = new Date('2026-06-01T00:00:00Z');
    const trialEndsAt = new Date(t0.getTime() + 7 * DAY);
    const sub = { plan: 'PRO', status: 'TRIALING', trialEndsAt };
    const at = (ms: number) => effectivePlan(sub, new Date(trialEndsAt.getTime() + ms));
    expect(at(-1).state).toBe('trial');
    expect(at(0).state).toBe('grace');
    expect(at(PLAN_GRACE_DAYS * DAY - 1).state).toBe('grace');
    const after = at(PLAN_GRACE_DAYS * DAY);
    expect(after).toMatchObject({ state: 'restricted', limits: 'FREE', readOnlyOverflow: false });
    expect(at(-1).limits).toBe('PRO');
    expect(at(1).limits).toBe('PRO'); // grace keeps paid limits
  });

  // ───────────── (4) past_due -> grace -> read-only ─────────────
  it('company: past_due keeps writing for 14 days, then every team workspace is 403 PLAN_READ_ONLY, reads and billing keep working, paying lifts it at once', async () => {
    const o = await mk();
    const { org, ws } = await companyWithTeamWs(o);
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    clock = Date.now() - 40 * DAY; // paid a month ago (everPaidAt is recorded)
    await billing.syncSubscription('sub_1', null);
    remote.sub_1!.status = 'past_due';
    clock = Date.now() - 2 * DAY; // payment failed two days ago
    await billing.syncSubscription('sub_1', null);
    clock = Date.now();
    expect((await status(o, org.id)).state).toBe('grace');
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);

    // grace over (stored graceUntil in the past)
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { graceUntil: new Date(Date.now() - 1000) } });
    expect((await status(o, org.id)).state).toBe('restricted');
    expect(await errOf(pushTo(o.id, ws.id, [envUp()]))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
    expect(await errOf(companies.invite(o.id, org.id, { email: 'x@volt.test' }))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
    expect(await errOf(companies.createTeam(o.id, org.id, 'T2'))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
    expect(await errOf(workspaces.create(o.id, 'new', (await prisma.team.findFirstOrThrow({ where: { organizationId: org.id } })).id))).toBeTruthy();
    // nothing deleted
    expect(await prisma.workspace.count({ where: { id: ws.id, deletedAt: null } })).toBe(1);
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id } })).toBe(1);
    // read still works, personal workspaces of members are unaffected
    expect((await workspaces.list(o.id)).team[0]).toMatchObject({ readOnly: 'plan' });
    const personal = await workspaces.create(o.id, 'mine');
    expect((await pushTo(o.id, personal.id, [envUp()])).applied).toHaveLength(1);

    // pays: invoice.paid -> fetch -> active
    remote.sub_1!.status = 'active';
    clock += 1000;
    await billing.syncSubscription('sub_1', null);
    expect(await orgSub(org.id)).toMatchObject({ status: 'ACTIVE', graceUntil: null });
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
  });

  it('cancel at period end: stays active with endsAt until the period ends; then deleted -> grace 14 d -> restricted', async () => {
    const o = await mk();
    const { org, ws } = await companyWithTeamWs(o);
    const periodEnd = clock + 5 * DAY;
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id], cancelAtPeriodEnd: true, periodEnd });
    await billing.syncSubscription('sub_1', null);
    const s = await status(o, org.id);
    expect(s).toMatchObject({ state: 'active', cancelAtPeriodEnd: true });
    expect(new Date(s.endsAt!).getTime()).toBe(periodEnd);
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);

    clock += 5 * DAY + 1000;
    remote.sub_1!.status = 'canceled';
    await billing.syncSubscription('sub_1', null);
    const row = await orgSub(org.id);
    expect(row.status).toBe('CANCELED');
    expect(row.graceUntil!.getTime()).toBe(clock + 14 * DAY);
    expect((await status(o, org.id)).state).toBe('grace');
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
    // resubscribe: a new subscription replaces the dead one
    remoteSub('sub_2', { status: 'active', seats: 5, acct: ['org', org.id] });
    clock += 1000;
    await billing.syncSubscription('sub_2', null);
    expect(await orgSub(org.id)).toMatchObject({ billingSubscriptionId: 'sub_2', status: 'ACTIVE', graceUntil: null });
  });

  it('paused and incomplete subscriptions are treated as lapsed (grace), resume clears it', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    for (const st of ['paused', 'incomplete', 'unpaid'] as const) {
      remoteSub('sub_1', { status: st, acct: ['org', org.id] });
      clock += 1000;
      await billing.syncSubscription('sub_1', null);
      expect((await status(o, org.id)).state, st).toBe('grace');
    }
    remote.sub_1!.status = 'active';
    clock += 1000;
    await billing.syncSubscription('sub_1', null);
    expect((await status(o, org.id)).state).toBe('active');
  });

  // DEFECT F8QA-04 (fixed, regression test): the "newest fetch wins" ordering uses the time the response was
  // received, not the state's age. Two fetches in flight: the one that started later but returned
  // first carries the NEWER state; the slow one that returns last carries the OLDER state and overwrites it.
  it('out-of-order responses in flight: the stale response that arrives last must not overwrite the newer state', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null); // baseline
    // Call A starts first and sees 'active' (slow response); then Polar flips to past_due;
    // call B starts later, sees 'past_due' and returns at once.
    billing.now = () => new Date(); // real clock: the response arrival time is what orders writes
    retrieveDelay = (_id, i) => (i === 1 ? 150 : 0);
    retrieveCount = 0;
    const a = billing.syncSubscription('sub_1', null); // snapshot taken now: active
    await new Promise((r) => setTimeout(r, 20));
    remote.sub_1!.status = 'past_due';
    clock += 1000;
    const b = billing.syncSubscription('sub_1', null); // snapshot: past_due, returns first
    await Promise.all([a, b]);
    expect((await orgSub(org.id)).status).toBe('PAST_DUE');
  });

  it('webhook order variants: revoked before updated, created after revoked for the same subscription id: last fetch decides, never a stale payload', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', acct: ['org', org.id] });
    // 'subscription.revoked' arrives first, but Polar's current state is active (resumed meanwhile).
    await billing.handleEvent(polarEvent('subscription.revoked', { id: 'sub_1', status: 'canceled', metadata: remote.sub_1!.metadata }));
    expect((await orgSub(org.id)).status).toBe('ACTIVE');
    clock += 1000;
    remote.sub_1!.status = 'canceled';
    await billing.handleEvent(polarEvent('subscription.created', { id: 'sub_1', status: 'active', metadata: remote.sub_1!.metadata }));
    expect((await orgSub(org.id)).status).toBe('CANCELED');
  });

  it('checkout.updated / order.paid events carrying only ids (no status, no metadata) re-fetch the subscription', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'past_due', acct: ['org', org.id] });
    await billing.handleEvent(polarEvent('checkout.updated', { subscription_id: 'sub_1', customer_id: 'cus_1', metadata: { accountKind: 'org', accountId: org.id } }));
    expect((await orgSub(org.id)).status).toBe('PAST_DUE');
    remote.sub_1!.status = 'active';
    clock += 1000;
    await billing.handleEvent(polarEvent('order.paid', { subscription_id: 'sub_1' }));
    expect((await orgSub(org.id)).status).toBe('ACTIVE');
    // an order of a one-time product has no subscription: acknowledged, nothing fetched
    calls.length = 0;
    await billing.handleEvent(polarEvent('order.paid', { subscription_id: null }));
    expect(calls).toHaveLength(0);
  });

  it('checkout in grace after the trial lapsed: charged at once (allow_trial false), then restrictions lift immediately', async () => {
    const o = await mk();
    const { org, ws } = await companyWithTeamWs(o);
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { trialEndsAt: new Date(Date.now() - 3 * DAY) } });
    expect((await status(o, org.id)).state).toBe('grace');
    await billing.checkout(o, 'org', org.id, { plan: 'BUSINESS', interval: 'MONTH', seats: 3 });
    const args = calls.find((c) => c.op === 'checkout.create')!.args as Record<string, unknown>;
    expect(args).toMatchObject({ allow_trial: false });
    expect(args).not.toHaveProperty('trial_interval');
    expect(args).not.toHaveProperty('trial_interval_count');
    remoteSub('sub_1', { status: 'active', seats: 3, acct: ['org', org.id], product: 'prod_bm' });
    await billing.syncSubscription('sub_1', null);
    expect((await status(o, org.id)).state).toBe('active');
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
  });

  it('trial expired and never paid (company): after grace it is restricted but NOT read-only; growth is blocked by Free limits (observation for PM)', async () => {
    const o = await mk();
    const { org, ws } = await companyWithTeamWs(o);
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { trialEndsAt: new Date(Date.now() - 30 * DAY) } });
    expect((await status(o, org.id)).state).toBe('restricted');
    // existing content stays writable for everybody (decision 5 reading: "lost a paid plan" only)
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
    // but cannot grow
    // past the Free team (FREE_TEAM: the owner plus invites up to the seat cap, one team)
    for (let i = 1; i < PLANS.FREE.seats; i++) await companies.invite(o.id, org.id, { email: `free${i}@volt.test` });
    expect((await errOf(companies.invite(o.id, org.id, { email: 'a@volt.test' })))?.code).toBe('PLAN_LIMIT_EXCEEDED');
    expect((await errOf(companies.createTeam(o.id, org.id, 'T2')))?.code).toBe('PLAN_LIMIT_EXCEEDED');
  });

  // ───────────── (7) seat decrease ─────────────
  it('CHARACTERISATION seats: a decrease is scheduled for renewal in Polar (next_period, no refund) and drops the local cap at once; cannot go below seats in use', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    await companies.invite(o.id, org.id, { email: 'a@volt.test' }); // used 2 (owner + pending)
    clock += 1000;
    const st = await billing.setSeats(o.id, 'org', org.id, 3);
    const updates = calls.filter((c) => c.op === 'subscriptions.update');
    expect(updates).toHaveLength(1);
    expect(updates[0]!.args).toEqual({ seats: 3, proration_behavior: 'next_period' });
    // Polar keeps billing 5 until renewal and holds 3 in pending_update.
    expect(remote.sub_1).toMatchObject({ seats: 5, pending_update: { seats: 3 } });
    expect(st.seats).toBe(3);
    expect(st.seatChange).toMatchObject({ from: 5, to: 3, seatsReleased: 'now', refund: false });
    expect((await orgSub(org.id)).seats).toBe(3); // synced as pending_update.seats ?? seats
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBe(3); // the cap drops at once
    await companies.invite(o.id, org.id, { email: 'b@volt.test' }); // used 3 = cap
    expect((await errOf(companies.invite(o.id, org.id, { email: 'c@volt.test' })))?.code).toBe('PLAN_LIMIT_EXCEEDED');
    // below in-use refused before Polar is touched
    calls.length = 0;
    expect(await errOf(billing.setSeats(o.id, 'org', org.id, 2))).toMatchObject({ code: 'SEATS_BELOW_USED', extra: { used: 3 } });
    expect(calls).toHaveLength(0);
    // back up to the billed count while the decrease is pending: the schedule is dropped, no invoice
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 5);
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ pending_update: null }]);
    expect(remote.sub_1).toMatchObject({ seats: 5, pending_update: null });
    expect((await orgSub(org.id)).seats).toBe(5);
    // an increase above the billed count is invoiced at once
    calls.length = 0;
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 7);
    expect(calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args)).toEqual([{ seats: 7, proration_behavior: 'invoice' }]);
  });

  it('seats forced below in-use from outside (portal / support): nobody is removed, accepts of held invites work, only growth is refused, status shows used > max', async () => {
    const o = await mk();
    const m1 = await mk();
    const m2 = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'active', seats: 5, acct: ['org', org.id] });
    await billing.syncSubscription('sub_1', null);
    const i1 = await companies.invite(o.id, org.id, { email: m1.email });
    await companies.acceptInvite(m1.id, i1.code, m1.email);
    const i2 = await companies.invite(o.id, org.id, { email: m2.email });
    // Polar says 1 seat now.
    remote.sub_1!.seats = 1;
    clock += 1000;
    await billing.syncSubscription('sub_1', null);
    const st = await status(o, org.id);
    expect(st.seatsInUse).toEqual({ used: 3, max: 1 });
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id } })).toBe(2);
    expect(await errOf(companies.acceptInvite(m2.id, i2.code, m2.email))).toBeNull(); // held invite still works
    expect((await errOf(companies.invite(o.id, org.id, { email: 'x@volt.test' })))?.code).toBe('PLAN_LIMIT_EXCEEDED');
    expect((await errOf(billing.setSeats(o.id, 'org', org.id, 2)))?.code).toBe('SEATS_BELOW_USED');
    expect((await errOf(billing.setSeats(o.id, 'org', org.id, 3)))).toBeNull(); // back to in-use is allowed
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id } })).toBe(3);
  });

  // DEFECT F8QA-05 (fixed, regression test): setSeats reads `used` outside the seat lock, then calls Polar.
  it('seat check races an invite: decreasing seats to exactly the in-use count while an invite lands never leaves used > quantity (10 rounds)', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 10; r++) {
      const o = await mk();
      const org = await companies.create(o.id, `R${r}`);
      remoteSub(`sub_${r}`, { status: 'active', seats: 5, acct: ['org', org.id] });
      await billing.syncSubscription(`sub_${r}`, null);
      for (let i = 0; i < 2; i++) await companies.invite(o.id, org.id, { email: `r${r}-${i}@volt.test` }); // used 3
      clock += 1000;
      await Promise.allSettled([billing.setSeats(o.id, 'org', org.id, 3), companies.invite(o.id, org.id, { email: `late${r}@volt.test` })]);
      const used = (await companies.seatUsage(org.id)).used;
      const cap = (await orgSub(org.id)).seats;
      if (used > cap) bad.push(`round ${r}: used=${used} seats=${cap}`);
    }
    expect(bad).toEqual([]);
  });

  // (Fixed by review #3 while QA ran; kept as a regression test.)
  it('bought 30 seats while the local trial is still running: the 11th invite is allowed (purchased quantity applies at once)', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    remoteSub('sub_1', { status: 'trialing', seats: 30, acct: ['org', org.id], trialEnd: Date.now() + 5 * DAY });
    await billing.syncSubscription('sub_1', null);
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBeGreaterThanOrEqual(30);
  });

  // ───────────── (3) limits for every key and plan ─────────────
  const KEYS: PlanLimitKey[] = ['seats', 'teams', 'workspaces', 'requestsPerWorkspace', 'chainBoardsPerWorkspace', 'mocksPerCollection'];
  const TIERS = Object.keys(PLANS) as PlanTierName[];
  it.each(TIERS.flatMap((t) => KEYS.map((k) => [t, k] as const)))('EntitlementService.assert %s / %s: at the limit allowed, limit+1 refused with details, shrinking and delta 0 always allowed', (tier, key) => {
    const acct = ent.account(tier.startsWith('TEAM_LEGACY') ? 'team' : 'user', 'x', {
      plan: tier as PlanTier,
      status: 'ACTIVE',
      billingSubscriptionId: 'sub',
      billingCustomerId: 'c',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      seats: 1,
      trialEndsAt: null,
      graceUntil: null,
    });
    const max = ent.limit(acct, key);
    if (!Number.isFinite(max)) {
      expect(() => ent.assert(acct, key, 1_000_000, 1)).not.toThrow();
      return;
    }
    expect(() => ent.assert(acct, key, max - 1, 1)).not.toThrow();
    expect(() => ent.assert(acct, key, max, 0)).not.toThrow();
    expect(() => ent.assert(acct, key, max + 50, -1)).not.toThrow();
    try {
      ent.assert(acct, key, max, 1);
      throw new Error('expected refusal');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).status).toBe(402);
      expect((e as AppError).code).toBe('PLAN_LIMIT_EXCEEDED');
      expect((e as AppError).extra).toEqual({ details: { limit: key, max, used: max, plan: tier, upgradable: key === 'seats' || tier !== 'BUSINESS' } });
    }
  });

  it('plan table is the single source: changing PLANS at runtime changes the enforced cap (nothing hard-coded server-side)', async () => {
    const o = await mk();
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerUserId: o.id } });
    const prev = PLANS.FREE.requestsPerWorkspace;
    (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = 3;
    try {
      const reqs: SyncChange[] = Array.from({ length: 5 }, () => {
        const id = randomUUID();
        return { op: 'upsert', table: 'request', rowId: id, data: { id, name: 'r' } };
      });
      const out = await pushTo(o.id, ws.id, reqs);
      expect(out.applied).toHaveLength(3);
      expect(out.refused).toHaveLength(2);
      expect(out.refused![0]).toMatchObject({ limit: 'requestsPerWorkspace', max: 3, plan: 'FREE', table: 'request' });
    } finally {
      (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = prev;
    }
  });

  it('mixed batch at the cap: refused rows are reported per row, everything else is applied, revisions stay contiguous, refused rows are not stored', async () => {
    const o = await mk();
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerUserId: o.id } });
    const cap = PLANS.FREE.requestsPerWorkspace;
    await prisma.apiRequest.createMany({ data: Array.from({ length: cap - 1 }, () => ({ id: randomUUID(), workspaceId: ws.id, name: 'x', method: 'GET', url: '', revision: 0n })) });
    const r1 = randomUUID();
    const r2 = randomUUID();
    const r3 = randomUUID();
    const up = (id: string): SyncChange => ({ op: 'upsert', table: 'request', rowId: id, data: { id, name: 'n' } });
    const batch: SyncChange[] = [envUp(), up(r1), envUp(), up(r2), envUp(), up(r3)];
    const out = await pushTo(o.id, ws.id, batch);
    expect(out.applied.map((a) => a.table)).toEqual(['environment', 'request', 'environment', 'environment']);
    expect(out.refused!.map((r) => r.rowId)).toEqual([r2, r3]);
    expect(out.applied.map((a) => Number(a.revision))).toEqual([1, 2, 3, 4]);
    expect(await prisma.apiRequest.count({ where: { id: { in: [r2, r3] } } })).toBe(0);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).currentRevision).toBe(4n);
    // an edit of a stored row over the cap, and a delete, still work; delete then create fits.
    const live = await prisma.apiRequest.count({ where: { workspaceId: ws.id, deletedAt: null } });
    expect(live).toBe(cap);
    const del: SyncChange = { op: 'delete', table: 'request', rowId: r1, data: null } as never;
    const out2 = await pushTo(o.id, ws.id, [del, up(r2)]);
    expect(out2.refused).toEqual([]);
    expect(out2.applied).toHaveLength(2);
  });

  it('existing over-limit user: personal workspace with 40 requests over a 30-cap: edits and deletes work, new ones refused, until usage is below the cap', async () => {
    const o = await mk();
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerUserId: o.id } });
    const cap = 30;
    const prev = PLANS.FREE.requestsPerWorkspace;
    (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = cap;
    try {
      const ids = Array.from({ length: 40 }, () => randomUUID());
      await prisma.apiRequest.createMany({ data: ids.map((id) => ({ id, workspaceId: ws.id, name: 'x', method: 'GET', url: '', revision: 0n })) });
      const up = (id: string, name = 'edited'): SyncChange => ({ op: 'upsert', table: 'request', rowId: id, data: { id, name } });
      const edit = await pushTo(o.id, ws.id, [up(ids[0]!)]);
      expect(edit.applied).toHaveLength(1);
      expect(edit.refused).toEqual([]);
      const fresh = await pushTo(o.id, ws.id, [up(randomUUID())]);
      expect(fresh.refused).toHaveLength(1);
      // delete 11 -> 29 live -> exactly one new fits in the same batch order
      const dels: SyncChange[] = ids.slice(0, 11).map((id) => ({ op: 'delete', table: 'request', rowId: id, data: null }) as never);
      const out = await pushTo(o.id, ws.id, [...dels, up(randomUUID()), up(randomUUID())]);
      expect(out.refused).toHaveLength(1);
      expect(await prisma.apiRequest.count({ where: { workspaceId: ws.id, deletedAt: null } })).toBe(30);
    } finally {
      (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = prev;
    }
  });

  it('legacy team plans are never read-only, even lapsed for years; their limits stay the pre-phase-8 values', async () => {
    const o = await mk();
    const team = await prisma.team.create({ data: { name: 'L', ownerId: o.id, members: { create: [{ userId: o.id, role: TeamRole.OWNER }] } } });
    await prisma.subscription.create({ data: { teamId: team.id, plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - 400 * DAY), billingCustomerId: 'c', billingSubscriptionId: 'sub_old' } as never });
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
    expect((await workspaces.list(o.id)).team[0]).not.toHaveProperty('readOnly');
    // And inside a company (post-migration shape): TEAM_LEGACY_PRO lapsed, same.
    const org = await prisma.organization.create({ data: { name: 'M', ownerId: o.id } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: o.id, role: OrgRole.OWNER } });
    await prisma.team.update({ where: { id: team.id }, data: { organizationId: org.id } });
    await prisma.subscription.update({ where: { teamId: team.id }, data: { teamId: null, organizationId: org.id, plan: 'TEAM_LEGACY_PRO' } });
    expect((await pushTo(o.id, ws.id, [envUp()])).applied).toHaveLength(1);
    expect((await workspaces.list(o.id)).team[0]).not.toHaveProperty('readOnly');
    const invite = await errOf(companies.invite(o.id, org.id, { email: 'new@volt.test' }));
    expect(invite).toBeNull(); // never PLAN_READ_ONLY
  });

  // F8QA-06 (fixed): decision 3 says migrated teams keep "today's limits"; today a user may own
  // any number of teams, so TEAM_LEGACY_* rows do not cap teams.
  it('migrated owner on TEAM_LEGACY_FREE can still create a second team like before the migration', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Acme');
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { plan: 'TEAM_LEGACY_FREE', status: 'ACTIVE', trialEndsAt: null, trialUsedAt: null } });
    await companies.createTeam(o.id, org.id, 'T1');
    await companies.createTeamForCaller(o.id, 'T2'); // what an old desktop does
  });
});
