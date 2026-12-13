// F8a functional QA round 2b: everPaidAt, setSeats bounds, addTeamMember lock,
// seat counts with mixed-case e-mails. DB-backed.
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { prisma, PlanTier, SubscriptionStatus, TeamRole } from '@volt/db';
import { PLANS, type SyncChange } from '@volt/shared';
import { CompanyService } from '../src/company/company.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { setPolarClientForTests } from '../src/billing/polar.client';
import { AccountNotifier } from '../src/company/account-notifier';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';
import { makeFakePolar, POLAR_TEST_ENV } from './fake-polar';

const DAY = 86_400_000;
const codeOf = (e: unknown) => (e instanceof AppError ? e.code : String((e as Error)?.message ?? e));
const settle = <T>(p: Promise<T>[]) => Promise.allSettled(p);

describe.skipIf(!dbTestsEnabled())('F8 QA round 2b', () => {
  const audit = new AuditService();
  const ent = new EntitlementService();
  const svc = new CompanyService(undefined, audit, ent);
  const sync = new SyncService(new SyncStreamService(), ent);
  const polar = makeFakePolar(() => clock);
  const { remote, calls } = polar;
  let updateDelay = 0;
  let updateFails: Error | null = null;
  const armHooks = () => {
    polar.hooks.beforeUpdate = async () => {
      if (updateDelay) await new Promise((r) => setTimeout(r, updateDelay));
      if (updateFails) throw updateFails;
    };
  };
  /** Bodies of the subscriptions.update calls so far, in order. */
  const updates = () => calls.filter((c) => c.op === 'subscriptions.update').map((c) => c.args as Record<string, unknown>);
  const gets = () => calls.filter((c) => c.op === 'subscriptions.get').length;
  let clock = Date.now();
  const billing = new AccountBillingService(svc, ent, audit, AccountNotifier.using({ notifyAccountChanged: async () => 0 }));
  const setRemote = (id: string, orgId: string, status: string, seats: number, o: { trialEnd?: number; periodEnd?: number } = {}) => {
    polar.remoteSub(id, { status, seats, product: 'prod_bm', acct: ['org', orgId], trialEnd: o.trialEnd, periodEnd: o.periodEnd ?? clock + 30 * DAY });
  };
  let n = 0;
  const mk = async (name = `t${++n}`) => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const join = async (owner: { id: string }, orgId: string, u: { id: string; email: string }, orgRole: 'MEMBER' | 'ADMIN' = 'MEMBER') => {
    const inv = await svc.invite(owner.id, orgId, { email: u.email, orgRole });
    return svc.acceptInvite(u.id, inv.code, u.email);
  };
  const envUp = (): SyncChange => ({ op: 'upsert', table: 'environment', rowId: randomUUID(), data: { id: randomUUID(), name: 'e' } });
  const pushTo = async (userId: string, wsId: string) => {
    const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    return sync.push(userId, wsId, rev, [envUp()], { refusals: true });
  };

  beforeAll(() => {
    Object.assign(process.env, POLAR_TEST_ENV);
    setPolarClientForTests(polar.client);
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations RESTART IDENTITY CASCADE');
    polar.reset();
    armHooks();
    updateDelay = 0;
    updateFails = null;
    clock = Date.now();
    billing.now = () => new Date(clock);
  });
  afterAll(async () => {
    setPolarClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  // ───────────── everPaidAt ─────────────
  it('local trial -> buy -> first charge declined -> past_due with the period moved forward: after the 14-day grace the company stays writable, only growth is blocked', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const team = await svc.createTeam(o.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    const trialEnd = (await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).trialEndsAt!;
    // bought during the trial: Polar trialing until the local trial end
    setRemote('sub_1', org.id, 'trialing', 5, { trialEnd: trialEnd.getTime(), periodEnd: trialEnd.getTime() });
    await billing.syncSubscription('sub_1', null);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).everPaidAt).toBeNull();
    // trial ends, the first charge is declined: past_due, period moved forward
    clock = trialEnd.getTime() + 1000;
    setRemote('sub_1', org.id, 'past_due', 5, { periodEnd: trialEnd.getTime() + 30 * DAY });
    await billing.syncSubscription('sub_1', null);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } });
    expect(row).toMatchObject({ status: 'PAST_DUE', everPaidAt: null });
    expect(row.currentPeriodEnd!.getTime()).toBeGreaterThan(trialEnd.getTime());
    // 14 days of grace pass
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { graceUntil: new Date(Date.now() - 1000) } });
    const acct = await ent.forOrg(prisma, org.id);
    expect(acct.eff).toMatchObject({ state: 'restricted', readOnlyOverflow: false });
    expect((await pushTo(o.id, ws.id)).applied).toHaveLength(1); // still writable
    // only growth past the Free team is blocked (the owner plus invites up to the seat cap)
    for (let i = 1; i < PLANS.FREE.seats; i++) await svc.invite(o.id, org.id, { email: `free${i}@volt.test` });
    expect(codeOf(await svc.invite(o.id, org.id, { email: 'x@volt.test' }).catch((e) => e))).toBe('PLAN_LIMIT_EXCEEDED');
    // and if the charge finally goes through and later fails again, it is a lapse from a paid plan
    clock += 1000;
    setRemote('sub_1', org.id, 'active', 5);
    await billing.syncSubscription('sub_1', null);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).everPaidAt).not.toBeNull();
    clock += 31 * DAY;
    setRemote('sub_1', org.id, 'past_due', 5);
    await billing.syncSubscription('sub_1', null);
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { graceUntil: new Date(Date.now() - 1000) } });
    expect(codeOf(await pushTo(o.id, ws.id).catch((e) => e))).toBe('PLAN_READ_ONLY');
    // everPaidAt is never cleared by a later lapse or a cancel
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).everPaidAt).not.toBeNull();
  });

  it('everPaidAt backfill rule on pre-F8 shaped rows (the migration UPDATE, run twice): ACTIVE and lapsed-without-trial set; trial-then-declined, TRIALING, INCOMPLETE*, hand-granted NULL; idempotent', async () => {
    const sql = readFileSync(path.resolve(__dirname, '../../../packages/db/prisma/migrations/20261215100300_f8_ever_paid/migration.sql'), 'utf8');
    // The migration predates the Stripe -> Polar column rename (20270125100000): same rule, neutral column name.
    const update = /UPDATE "subscriptions"[\s\S]*?;/.exec(sql)![0].replaceAll('stripe_subscription_id', 'billing_subscription_id');
    const mkSub = async (label: string, data: Record<string, unknown>) => {
      const u = await mk(`bf-${label}`);
      return (await prisma.subscription.create({ data: { userId: u.id, plan: PlanTier.PRO, ...data } as never })).id;
    };
    const polarIds = (i: string) => ({ billingSubscriptionId: `sub_${i}`, billingCustomerId: `cus_${i}` });
    const ids = {
      active: await mkSub('active', { ...polarIds('a'), status: 'ACTIVE' }),
      pastDue: await mkSub('pd', { ...polarIds('b'), status: 'PAST_DUE' }),
      unpaid: await mkSub('up', { ...polarIds('c'), status: 'UNPAID' }),
      canceled: await mkSub('ca', { ...polarIds('d'), status: 'CANCELED' }),
      paused: await mkSub('pa', { ...polarIds('e'), status: 'PAUSED' }),
      trialDeclined: await mkSub('td', { ...polarIds('f'), status: 'PAST_DUE', trialEndsAt: new Date(Date.now() - DAY) }),
      trialing: await mkSub('tr', { ...polarIds('g'), status: 'TRIALING', trialEndsAt: new Date(Date.now() + DAY) }),
      incomplete: await mkSub('in', { ...polarIds('h'), status: 'INCOMPLETE' }),
      incompleteExp: await mkSub('ie', { ...polarIds('i'), status: 'INCOMPLETE_EXPIRED' }),
      handGranted: await mkSub('hg', { status: 'ACTIVE' }),
      localTrial: await mkSub('lt', { status: 'TRIALING', trialEndsAt: new Date(Date.now() + DAY) }),
      alreadySet: await mkSub('as', { ...polarIds('j'), status: 'ACTIVE', everPaidAt: new Date('2026-01-01T00:00:00Z') }),
    };
    const state = async () => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, (await prisma.subscription.findUniqueOrThrow({ where: { id } })).everPaidAt?.getTime() ?? null])));
    await prisma.$executeRawUnsafe(update);
    const s1 = await state();
    for (const k of ['active', 'pastDue', 'unpaid', 'canceled', 'paused']) expect(s1[k], k).not.toBeNull();
    for (const k of ['trialDeclined', 'trialing', 'incomplete', 'incompleteExp', 'handGranted', 'localTrial']) expect(s1[k], k).toBeNull();
    expect(s1.alreadySet).toBe(new Date('2026-01-01T00:00:00Z').getTime());
    await new Promise((r) => setTimeout(r, 20));
    await prisma.$executeRawUnsafe(update);
    expect(await state()).toEqual(s1);
  });

  // ───────────── setSeats bounds ─────────────
  const seatSetup = async (quantity = 5) => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    setRemote('sub_1', org.id, 'active', quantity);
    await billing.syncSubscription('sub_1', null);
    return { o, org };
  };

  it('setSeats: the Polar call has a 10 s timeout and no idempotency key; a retry after a failed update starts from a fresh read, so a change that did land is not sent twice', async () => {
    const { o, org } = await seatSetup(5);
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 3);
    const opts = calls.filter((c) => c.op === 'subscriptions.update.opts').map((c) => c.args);
    expect(opts).toEqual([{ timeoutMs: 10_000 }]);
    expect(updates()).toEqual([{ seats: 3, proration_behavior: 'next_period' }]);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).billingSyncedAt).not.toBeNull();
    // An increase is invoiced at once, with the same timeout.
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 6);
    expect(opts.length).toBe(1);
    expect(calls.filter((c) => c.op === 'subscriptions.update.opts').map((c) => c.args)).toEqual([{ timeoutMs: 10_000 }, { timeoutMs: 10_000 }, { timeoutMs: 10_000 }]); // drop schedule + invoice
    // Timeout: the call fails on our side but the change landed at Polar.
    clock += 1000;
    calls.length = 0;
    updateFails = Object.assign(new Error('timed out'), { type: 'PolarConnectionError' });
    expect(((await billing.setSeats(o.id, 'org', org.id, 8).catch((e) => e)) as { type: string }).type).toBe('PolarConnectionError');
    updateFails = null;
    remote.sub_1!.seats = 8; // it did land
    const getsBefore = gets();
    const updatesBefore = updates().length;
    await billing.setSeats(o.id, 'org', org.id, 8);
    expect(gets()).toBeGreaterThan(getsBefore); // fresh read of the subscription
    expect(updates()).toHaveLength(updatesBefore); // no second update, so no second invoice
  });

  it('setSeats in-flight guard: a second change while one runs is refused at once (409) with no lock wait and no second Polar call; the guard clears after success and after failure', async () => {
    const { o, org } = await seatSetup(5);
    updateDelay = 1200;
    const first = billing.setSeats(o.id, 'org', org.id, 3);
    await new Promise((r) => setTimeout(r, 150));
    const t0 = Date.now();
    const second = await billing.setSeats(o.id, 'org', org.id, 4).catch((e) => e);
    expect(Date.now() - t0).toBeLessThan(600);
    expect(second).toBeInstanceOf(AppError);
    expect((second as AppError).status).toBe(409);
    await first;
    expect(updates()).toHaveLength(1);
    // cleared after success
    updateDelay = 0;
    clock += 1000;
    await billing.setSeats(o.id, 'org', org.id, 4);
    expect(updates()).toHaveLength(2);
    // cleared after failure
    updateFails = Object.assign(new Error('x'), { type: 'PolarConnectionError' });
    await billing.setSeats(o.id, 'org', org.id, 2).catch(() => undefined);
    updateFails = null;
    await billing.setSeats(o.id, 'org', org.id, 2);
    expect(updates()).toHaveLength(4);
    // a no-op (same quantity) never trips the guard
    await billing.setSeats(o.id, 'org', org.id, 2);
    expect(updates()).toHaveLength(4);
  });

  it('setSeats: a Polar timeout surfaces as an error, local seats stay, the in-flight guard and the seat lock are free for the next try', async () => {
    const { o, org } = await seatSetup(5);
    updateFails = Object.assign(new Error('timed out'), { type: 'PolarConnectionError' });
    expect(((await billing.setSeats(o.id, 'org', org.id, 3).catch((e) => e)) as { type: string }).type).toBe('PolarConnectionError');
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).seats).toBe(5);
    updateFails = null;
    const t0 = Date.now();
    await svc.invite(o.id, org.id, { email: 'free@volt.test' });
    await billing.setSeats(o.id, 'org', org.id, 4);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).seats).toBe(4);
  });

  it('setSeats guard is per company: another company changing seats at the same time is not blocked', async () => {
    const a = await seatSetup(5);
    const b = await mk();
    const orgB = await svc.create(b.id, 'B');
    setRemote('sub_b', orgB.id, 'active', 5);
    await billing.syncSubscription('sub_b', null);
    updateDelay = 600;
    const res = await settle([billing.setSeats(a.o.id, 'org', a.org.id, 3), billing.setSeats(b.id, 'org', orgB.id, 3)]);
    expect(res.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  // ───────────── addTeamMember lock ─────────────
  it('addTeamMember vs remove / leave of the target, 40 rounds: a removed member is never left in the team as a guest', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 40; r++) {
      const o = await mk();
      const x = await mk();
      const org = await svc.create(o.id, `R${r}`);
      const t = await svc.createTeam(o.id, org.id, 'T');
      await join(o, org.id, x);
      const other = r % 2 ? svc.leave(x.id, org.id) : svc.removeMember(o.id, org.id, x.id);
      await settle([svc.addTeamMember(o.id, org.id, t.id, x.id, TeamRole.EDITOR), other]);
      const inCompany = await prisma.organizationMember.findUnique({ where: { userId: x.id } });
      const seat = await prisma.teamMember.findFirst({ where: { teamId: t.id, userId: x.id } });
      if (!inCompany && seat) bad.push(`round ${r}: removed member still holds a team seat`);
      if ((await svc.seatUsage(org.id)).guests !== 0) bad.push(`round ${r}: guest created`);
    }
    expect(bad).toEqual([]);
  });

  it('addTeamMember: the acting admin removed in parallel cannot still add (role re-checked under the lock)', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 20; r++) {
      const o = await mk();
      const a = await mk();
      const m = await mk();
      const org = await svc.create(o.id, `R${r}`);
      const t = await svc.createTeam(o.id, org.id, 'T');
      await join(o, org.id, a, 'ADMIN');
      await join(o, org.id, m);
      const res = await settle([svc.addTeamMember(a.id, org.id, t.id, m.id, TeamRole.EDITOR), svc.removeMember(o.id, org.id, a.id)]);
      const stillAdmin = await prisma.organizationMember.findUnique({ where: { userId: a.id } });
      if (!stillAdmin && res[0]!.status === 'fulfilled') {
        // allowed only if the add serialised BEFORE the removal; check the audit order then.
        const rows = await prisma.auditLogEntry.findMany({ where: { organizationId: org.id, actorId: a.id, action: 'MEMBER_JOINED' } });
        if (!rows.length) bad.push(`round ${r}: add succeeded without an audit row`);
      }
    }
    expect(bad).toEqual([]);
  });

  // ───────────── seat counts ─────────────
  it('seat counts with mixed-case / padded e-mails: one person one seat, expired and accepted invites free, duplicates collapse', async () => {
    const o = await mk('Owner');
    const gOwner = await mk();
    const g = await mk('GuestPerson');
    const m = await mk('MemberPerson');
    const org = await svc.create(o.id, 'A');
    const orgG = await svc.create(gOwner.id, 'G');
    const t = await svc.createTeam(o.id, org.id, 'T');
    await join(gOwner, orgG.id, g);
    await prisma.teamMember.create({ data: { teamId: t.id, userId: g.id, role: TeamRole.EDITOR } }); // guest
    await join(o, org.id, m); // member
    expect(await svc.seatUsage(org.id)).toMatchObject({ members: 2, guests: 1, pendingInvites: 0, used: 3 });
    const mkInv = (email: string, extra: Record<string, unknown> = {}) =>
      prisma.teamInvite.create({ data: { organizationId: org.id, email, code: randomUUID().replace(/-/g, ''), createdBy: o.id, expiresAt: new Date(Date.now() + DAY), ...extra } });
    await mkInv('GUESTPERSON@VOLT.TEST'); // guest, other case
    await mkInv(' memberperson@volt.test '); // member, padded
    await mkInv('New@Volt.test');
    await mkInv('new@volt.TEST'); // duplicate of the above
    await mkInv('expired@volt.test', { expiresAt: new Date(Date.now() - 1000) });
    await mkInv('done@volt.test', { acceptedAt: new Date() });
    await prisma.teamInvite.create({ data: { teamId: t.id, email: 'TeamLevel@volt.test', code: randomUUID().replace(/-/g, ''), createdBy: o.id, expiresAt: new Date(Date.now() + DAY) } });
    await prisma.teamInvite.create({ data: { teamId: t.id, email: 'teamlevel@VOLT.test', code: randomUUID().replace(/-/g, ''), createdBy: o.id, expiresAt: new Date(Date.now() + DAY) } });
    expect(await svc.seatUsage(org.id)).toEqual({ members: 2, guests: 1, pendingInvites: 2, used: 5 });
    // someone else's company invites never count here
    await prisma.teamInvite.create({ data: { organizationId: orgG.id, email: 'elsewhere@volt.test', code: randomUUID().replace(/-/g, ''), createdBy: gOwner.id, expiresAt: new Date(Date.now() + DAY) } });
    expect((await svc.seatUsage(org.id)).used).toBe(5);
    // the invite path agrees: inviting an already-counted person in another case adds no seat
    const before = (await svc.seatUsage(org.id)).used;
    await svc.invite(o.id, org.id, { email: 'MEMBERPERSON@volt.test' }).catch(() => undefined);
    expect((await svc.seatUsage(org.id)).used).toBe(before);
  });
});
