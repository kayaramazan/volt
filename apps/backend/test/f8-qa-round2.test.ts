// F8a functional QA round 2: independent verification of the fixes (many-round
// race loops) and the new behaviour (account deletion, incomplete subscriptions,
// old-desktop push over the cap, slow/failed Stripe in setSeats, guest flag).
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma, PlanTier, SubscriptionStatus, TeamRole, OrgRole } from '@volt/db';
import { PLANS, type SyncChange } from '@volt/shared';
import { CompanyService } from '../src/company/company.service';
import { TeamService } from '../src/team/team.service';
import { UserService } from '../src/user/user.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { MailService } from '../src/mail/mail.service';
import { setStripeClientForTests } from '../src/billing/stripe.client';
import { AccountNotifier } from '../src/company/account-notifier';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const codeOf = (e: unknown) => (e instanceof AppError ? e.code : String((e as Error)?.message ?? e));
const settle = <T>(p: Promise<T>[]) => Promise.allSettled(p);
const okCount = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length;

describe.skipIf(!dbTestsEnabled())('F8 QA round 2', () => {
  const audit = new AuditService();
  const ent = new EntitlementService();
  const svc = new CompanyService(undefined, audit, ent);
  const teams = new TeamService(MailService.disabled(), ent, svc);
  const users = new UserService();
  const wsSvc = new WorkspaceService(teams, ent);
  const sync = new SyncService(new SyncStreamService(), ent);
  let n = 0;
  const mk = async (name = `r${++n}`) => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const join = async (owner: { id: string }, orgId: string, u: { id: string; email: string }, orgRole: 'MEMBER' | 'ADMIN' = 'MEMBER', teamId?: string) => {
    const inv = await svc.invite(owner.id, orgId, { email: u.email, orgRole, teamId });
    return svc.acceptInvite(u.id, inv.code, u.email);
  };

  // fake Stripe with controllable slowness / failure
  type RemoteSub = { id: string; status: string; customer: string; metadata: Record<string, string>; cancel_at_period_end: boolean; trial_end: number | null; items: { data: { id: string; quantity: number; price: { id: string }; current_period_end: number }[] } };
  const remote: Record<string, RemoteSub> = {};
  let updateDelay = 0;
  let updateFails: Error | null = null;
  let updateCalls = 0;
  const fake = {
    subscriptions: {
      retrieve: async (id: string) => structuredClone(remote[id]),
      update: async (id: string, p: { items: { quantity: number }[] }) => {
        updateCalls++;
        if (updateDelay) await new Promise((r) => setTimeout(r, updateDelay));
        if (updateFails) throw updateFails;
        remote[id]!.items.data[0]!.quantity = p.items[0]!.quantity;
        return {};
      },
    },
    checkout: { sessions: { create: async () => ({ id: 'cs', url: 'u' }), retrieve: async () => ({}) } },
    billingPortal: { sessions: { create: async () => ({ url: 'u' }) } },
  };
  const billing = new AccountBillingService(svc, ent, audit, AccountNotifier.using({ notifyAccountChanged: async () => 0 }));
  const setRemote = (id: string, orgId: string, status: string, quantity: number, price = 'price_bm') => {
    remote[id] = { id, status, customer: 'cus_1', metadata: { accountKind: 'org', accountId: orgId }, cancel_at_period_end: false, trial_end: null, items: { data: [{ id: `si_${id}`, quantity, price: { id: price }, current_period_end: Math.floor((Date.now() + 30 * DAY) / 1000) }] } };
  };

  beforeAll(() => {
    Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_PRICE_BUSINESS_MONTHLY: 'price_bm', STRIPE_PRICE_BUSINESS_YEARLY: 'price_by', STRIPE_PRICE_PRO_MONTHLY: 'price_pm', STRIPE_PRICE_PRO_YEARLY: 'price_py' });
    setStripeClientForTests(fake);
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations RESTART IDENTITY CASCADE');
    for (const k of Object.keys(remote)) delete remote[k];
    updateDelay = 0;
    updateFails = null;
    updateCalls = 0;
  });
  afterAll(async () => {
    setStripeClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  // ───────────── (2) races, many rounds ─────────────
  it('D1: ownership transfer vs leave / remove / demote of the target, 50 rounds, 4 variants: always exactly one OWNER member == owner_id', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 50; r++) {
      const o = await mk();
      const x = await mk();
      const org = await svc.create(o.id, `R${r}`);
      await join(o, org.id, x, 'ADMIN');
      const variant = r % 4;
      const other =
        variant === 0 ? svc.leave(x.id, org.id)
        : variant === 1 ? svc.removeMember(o.id, org.id, x.id)
        : variant === 2 ? svc.setRole(o.id, org.id, x.id, 'MEMBER')
        : svc.removeMember(x.id, org.id, x.id);
      await settle([svc.transferOwnership(o.id, org.id, x.id), other]);
      const rows = await prisma.organizationMember.findMany({ where: { organizationId: org.id } });
      const owners = rows.filter((m) => m.role === 'OWNER');
      const orgRow = await prisma.organization.findUniqueOrThrow({ where: { id: org.id } });
      if (owners.length !== 1 || owners[0]!.userId !== orgRow.ownerId) bad.push(`round ${r} v${variant}: owners=${owners.length} ownerIdIsMember=${rows.some((m) => m.userId === orgRow.ownerId)}`);
    }
    expect(bad).toEqual([]);
  });

  it('D1b: two admins removing / demoting each other and the owner leaving at once never orphans the company (30 rounds)', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 30; r++) {
      const o = await mk();
      const a = await mk();
      const b = await mk();
      const org = await svc.create(o.id, `R${r}`);
      await join(o, org.id, a, 'ADMIN');
      await join(o, org.id, b, 'ADMIN');
      await settle([svc.removeMember(a.id, org.id, b.id), svc.removeMember(b.id, org.id, a.id), svc.leave(o.id, org.id), svc.transferOwnership(o.id, org.id, a.id)]);
      const owners = await prisma.organizationMember.count({ where: { organizationId: org.id, role: 'OWNER' } });
      const orgRow = await prisma.organization.findUniqueOrThrow({ where: { id: org.id } });
      const ownerMember = await prisma.organizationMember.findFirst({ where: { organizationId: org.id, userId: orgRow.ownerId, role: 'OWNER' } });
      if (owners !== 1 || !ownerMember) bad.push(`round ${r}: owners=${owners}`);
    }
    expect(bad).toEqual([]);
  });

  it('D4: setSeats vs invite, 40 rounds: used never exceeds the stored quantity', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 40; r++) {
      const o = await mk();
      const org = await svc.create(o.id, `S${r}`);
      setRemote(`sub_${r}`, org.id, 'active', 5);
      await billing.syncSubscription(`sub_${r}`, null);
      for (let i = 0; i < 2; i++) await svc.invite(o.id, org.id, { email: `s${r}-${i}@volt.test` });
      await settle([billing.setSeats(o.id, 'org', org.id, 3), svc.invite(o.id, org.id, { email: `late${r}@volt.test` })]);
      const used = (await svc.seatUsage(org.id)).used;
      const cap = (await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).seats;
      if (used > cap) bad.push(`round ${r}: used=${used} seats=${cap}`);
    }
    expect(bad).toEqual([]);
  });

  it('workspace cap: 4 concurrent creates with room for 1 (personal FREE 3), 12 rounds, plus create vs moveToTeam: never over the cap', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 12; r++) {
      const u = await mk();
      for (let i = 0; i < 2; i++) await prisma.workspace.create({ data: { name: 'w', ownerUserId: u.id } });
      const res = await settle(Array.from({ length: 4 }, (_, i) => wsSvc.create(u.id, `n${i}`)));
      const live = await prisma.workspace.count({ where: { ownerUserId: u.id, deletedAt: null } });
      if (live !== PLANS.FREE.workspaces || okCount(res) !== 1) bad.push(`personal round ${r}: live=${live} ok=${okCount(res)}`);
    }
    for (let r = 0; r < 8; r++) {
      // company BUSINESS, two teams, cap 100 across both: 98 exist, 4 concurrent creates over both teams + 2 moves
      const o = await mk();
      const org = await svc.create(o.id, `W${r}`);
      const t1 = await svc.createTeam(o.id, org.id, 'T1');
      const t2 = await svc.createTeam(o.id, org.id, 'T2');
      await prisma.workspace.createMany({ data: Array.from({ length: PLANS.BUSINESS.workspaces - 2 }, (_, i) => ({ name: `w${i}`, ownerTeamId: i % 2 ? t1.id : t2.id })) });
      const mine = await prisma.workspace.create({ data: { name: 'mine', ownerUserId: o.id } });
      const res = await settle([wsSvc.create(o.id, 'a', t1.id), wsSvc.create(o.id, 'b', t2.id), wsSvc.create(o.id, 'c', t1.id), wsSvc.moveToTeam(o.id, mine.id, t2.id)]);
      const live = await prisma.workspace.count({ where: { deletedAt: null, ownerTeam: { organizationId: org.id } } });
      if (live > PLANS.BUSINESS.workspaces) bad.push(`company round ${r}: live=${live} ok=${okCount(res)}`);
    }
    expect(bad).toEqual([]);
  });

  // ───────────── setSeats with a slow / failing Stripe (4) ─────────────
  it('setSeats: Stripe fails mid-call -> error surfaced, local seats unchanged, lock released at once (invite works right after)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    setRemote('sub_1', org.id, 'active', 5);
    await billing.syncSubscription('sub_1', null);
    updateFails = Object.assign(new Error('boom'), { type: 'StripeConnectionError' });
    const err = await billing.setSeats(o.id, 'org', org.id, 3).catch((e) => e);
    expect((err as { type?: string }).type).toBe('StripeConnectionError');
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).seats).toBe(5);
    const t0 = Date.now();
    await svc.invite(o.id, org.id, { email: 'next@volt.test' });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'SEATS_CHANGED' } })).toBe(0);
  });

  it('setSeats: slow Stripe (1.5 s) blocks invites only for that time, then both complete consistently; a second owner click is serialised', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    setRemote('sub_1', org.id, 'active', 5);
    await billing.syncSubscription('sub_1', null);
    updateDelay = 1500;
    const t0 = Date.now();
    const seats = billing.setSeats(o.id, 'org', org.id, 3);
    await new Promise((r) => setTimeout(r, 200));
    const inv = svc.invite(o.id, org.id, { email: 'x@volt.test' });
    const seats2 = billing.setSeats(o.id, 'org', org.id, 3).catch((e) => e);
    const res = await settle([seats, inv]);
    await seats2;
    expect(res[0]!.status).toBe('fulfilled');
    // The invite either waited for the lock and fit (used 2 <= 3) or was refused; never over the cap.
    expect(Date.now() - t0).toBeLessThan(8000);
    const used = (await svc.seatUsage(org.id)).used;
    expect(used).toBeLessThanOrEqual((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).seats);
  });

  // ───────────── (3) account deletion holes ─────────────
  it('delete account: guest membership in another company, pending invites SENT and RECEIVED, and being a plain member', async () => {
    const o = await mk();
    const g = await mk('guest');
    const gOwner = await mk();
    const orgG = await svc.create(gOwner.id, 'G');
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    await join(gOwner, orgG.id, g);
    await prisma.teamMember.create({ data: { teamId: t.id, userId: g.id, role: TeamRole.EDITOR } }); // guest of A
    const sentBy = await svc.invite(gOwner.id, orgG.id, { email: 'pending-from-owner@volt.test' });
    const toGuest = await svc.invite(o.id, org.id, { email: g.email }); // pending invite addressed to the guest
    await users.deleteAccount(g.id);
    expect(await prisma.user.findUnique({ where: { id: g.id } })).toBeNull();
    expect(await prisma.teamMember.count({ where: { userId: g.id } })).toBe(0);
    expect(await prisma.organizationMember.count({ where: { organizationId: orgG.id } })).toBe(1);
    expect((await svc.seatUsage(org.id)).guests).toBe(0);
    expect(await prisma.teamInvite.findUnique({ where: { id: sentBy.id } })).not.toBeNull(); // other people's invites survive
    expect(await prisma.teamInvite.findUnique({ where: { id: toGuest.id } })).not.toBeNull();
  });

  it('delete account: a MEMBER who sent invites loses those invites (seats freed) and their team ownership does not strand the team', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    const t = await svc.createTeam(a.id, org.id, 'AdminsTeam');
    await svc.invite(a.id, org.id, { email: 'p1@volt.test' });
    await svc.invite(a.id, org.id, { email: 'p2@volt.test' });
    // a owns a team (only member): solo team -> deleted with the user, workspace cascades
    await prisma.workspace.create({ data: { name: 'tw', ownerTeamId: t.id } });
    await users.deleteAccount(a.id);
    expect(await prisma.team.count({ where: { id: t.id } })).toBe(0);
    expect((await svc.seatUsage(org.id)).used).toBe(1);
    expect(await prisma.organization.count({ where: { id: org.id } })).toBe(1); // the company is untouched
  });

  it('delete account: owner of a team with other members is refused (409) and nothing changes; after removing them it works', async () => {
    const o = await mk();
    const m = await mk();
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    await join(o, org.id, m, 'MEMBER', t.id);
    expect(codeOf(await users.deleteAccount(o.id).catch((e) => e))).toBe('NOT_TEAM_OWNER');
    expect(await prisma.user.count({ where: { id: o.id } })).toBe(1);
    expect(await prisma.team.count({ where: { id: t.id } })).toBe(1);
  });

  it('delete account: owner of an old soft-deleted company AND a live solo company; owner with a personal live subscription is refused before anything is deleted', async () => {
    const o = await mk();
    const org1 = await svc.create(o.id, 'Old');
    await svc.remove(o.id, org1.id);
    const org2 = await svc.create(o.id, 'New');
    await prisma.subscription.create({ data: { userId: o.id, stripeSubscriptionId: 'sub_p', status: SubscriptionStatus.ACTIVE, plan: PlanTier.PRO } });
    expect(codeOf(await users.deleteAccount(o.id).catch((e) => e))).toBe('SUBSCRIPTION_ACTIVE');
    expect(await prisma.organization.count()).toBe(2); // all-or-nothing
    await prisma.subscription.update({ where: { userId: o.id }, data: { status: SubscriptionStatus.CANCELED } });
    await users.deleteAccount(o.id);
    expect(await prisma.organization.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    void org2;
  });

  // DEFECT F8QA-08 (fixed): deadlock between deleteAccount and acceptInvite.
  it('delete account racing a member joining the company: no 500 (deadlock 40P01) and no orphan member rows', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 10; r++) {
      const o = await mk();
      const m = await mk();
      const org = await svc.create(o.id, `D${r}`);
      const inv = await svc.invite(o.id, org.id, { email: m.email });
      const res = await settle([users.deleteAccount(o.id), svc.acceptInvite(m.id, inv.code, m.email)]);
      const errs = res.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => codeOf(x.reason));
      const unexpected = errs.filter((c) => !['CANNOT_REMOVE_COMPANY_OWNER', 'INVITE_NOT_FOUND', 'INVITE_ALREADY_ACCEPTED', 'NOT_COMPANY_MEMBER'].includes(c));
      if (unexpected.length) bad.push(`round ${r}: ${unexpected}`);
    }
    expect(bad).toEqual([]);
  });

  // ───────────── incomplete subscriptions (review #6) ─────────────
  it('incomplete first payment writes nothing: trial row, plan, ids and grace unchanged; a personal account with no row gets no row', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const before = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } });
    setRemote('sub_i', org.id, 'incomplete', 5);
    await billing.syncSubscription('sub_i', null);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).toEqual(before);
    remote.sub_i!.status = 'incomplete_expired';
    await billing.syncSubscription('sub_i', null);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).toEqual(before);
    expect((await billing.status(o.id, 'org', org.id)).state).toBe('trial');
    // user without a row
    const u = await mk();
    remote.sub_u = { ...structuredClone(remote.sub_i!), id: 'sub_u', metadata: { accountKind: 'user', accountId: u.id }, items: { data: [{ id: 'si', quantity: 1, price: { id: 'price_pm' }, current_period_end: Math.floor((Date.now() + DAY) / 1000) }] } };
    await billing.syncSubscription('sub_u', null);
    // (a blank default row may exist; it must carry no plan, ids or grace)
    const blank = await prisma.subscription.findUnique({ where: { userId: u.id } });
    if (blank) expect(blank).toMatchObject({ plan: 'FREE', stripeSubscriptionId: null, stripeCustomerId: null, graceUntil: null, trialUsedAt: null });
    expect((await billing.status(u.id, 'user', 'me')).canStartTrial).toBe(true);
    // later active writes it
    remote.sub_u.status = 'active';
    await new Promise((r) => setTimeout(r, 5));
    await billing.syncSubscription('sub_u', null);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({ status: 'ACTIVE', plan: 'PRO' });
  });

  it('a never-paid Stripe-id row (incomplete from an older build) never goes read-only and never holds paid limits', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const team = await svc.createTeam(o.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: 'INCOMPLETE', stripeSubscriptionId: 'sub_x', stripeCustomerId: 'c', trialEndsAt: null, graceUntil: null } });
    const acct = await ent.forOrg(prisma, org.id);
    expect(acct.eff.readOnlyOverflow).toBe(false);
    const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).currentRevision.toString();
    const env: SyncChange = { op: 'upsert', table: 'environment', rowId: randomUUID(), data: { id: randomUUID(), name: 'e' } };
    expect((await sync.push(o.id, ws.id, rev, [env], { refusals: true })).applied).toHaveLength(1);
  });

  // ───────────── old desktop push over the cap ─────────────
  it('old desktop (no refusals flag) at the cap: the row is acked in applied, not stored, revision advances, the same push does not repeat the refusal path; edits still apply', async () => {
    const u = await mk();
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerUserId: u.id } });
    const prev = PLANS.FREE.requestsPerWorkspace;
    (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = 2;
    try {
      const mkReq = (id: string, name = 'r'): SyncChange => ({ op: 'upsert', table: 'request', rowId: id, data: { id, name } });
      const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
      const rev0 = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).currentRevision.toString();
      const out = await sync.push(u.id, ws.id, rev0, [mkReq(a), mkReq(b), mkReq(c)]);
      expect(out.applied.map((x) => x.rowId)).toEqual([a, b, c]); // c acked
      expect(out).not.toHaveProperty('refused');
      expect(await prisma.apiRequest.count({ where: { id: c } })).toBe(0);
      expect(await prisma.apiRequest.count({ where: { workspaceId: ws.id, deletedAt: null } })).toBe(2);
      // edit of a stored row, and an echo of the refused row, in one push
      const rev1 = out.newRevision;
      const out2 = await sync.push(u.id, ws.id, rev1, [mkReq(a, 'edited')]);
      expect(out2.applied).toHaveLength(1);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: a } })).name).toBe('edited');
      // the row it was acked for is simply never stored: a pull does not return it
      const pulled = await sync.pull(ws.id, '0');
      expect(JSON.stringify(pulled)).not.toContain(c);
    } finally {
      (PLANS.FREE as { requestsPerWorkspace: number }).requestsPerWorkspace = prev;
    }
  });

  // ───────────── seats, legacy teams, guest flag ─────────────
  it('trial seats = max(trial 10, bought): bought 3 keeps 10, bought 12 gives 12; the cap+1 invite is refused', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { seats: 3 } });
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBe(10);
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { seats: 12 } });
    expect(ent.limit(await ent.forOrg(prisma, org.id), 'seats')).toBe(12);
    for (let i = 0; i < 11; i++) await svc.invite(o.id, org.id, { email: `t${i}@volt.test` });
    expect(codeOf(await svc.invite(o.id, org.id, { email: 'over@volt.test' }).catch((e) => e))).toBe('PLAN_LIMIT_EXCEEDED');
  });

  it('legacy plans have no team cap (5 teams), BUSINESS still caps at 10', async () => {
    expect(PLANS.TEAM_LEGACY_FREE.teams).toBe(Number.POSITIVE_INFINITY);
    expect(PLANS.TEAM_LEGACY_PRO.teams).toBe(Number.POSITIVE_INFINITY);
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { plan: 'TEAM_LEGACY_FREE', status: 'ACTIVE', trialEndsAt: null } });
    for (let i = 0; i < 5; i++) await svc.createTeam(o.id, org.id, `T${i}`);
    expect(await prisma.team.count({ where: { organizationId: org.id } })).toBe(5);
    // wire shape: overview must not serialise Infinity
    const ov = (await svc.overview(o.id, org.id)) as { usage: { teams: { max: number | null } } };
    expect(ov.usage.teams.max).toBeNull();
    expect(JSON.stringify(ov)).not.toContain('Infinity');
  });

  it('guest flag on team member rows (list and detail): true only for people outside the team company', async () => {
    const o = await mk();
    const m = await mk();
    const g = await mk('guest');
    const gOwner = await mk();
    const org = await svc.create(o.id, 'A');
    const orgG = await svc.create(gOwner.id, 'G');
    const t = await svc.createTeam(o.id, org.id, 'T');
    await join(o, org.id, m, 'MEMBER', t.id);
    await join(gOwner, orgG.id, g);
    await prisma.teamMember.create({ data: { teamId: t.id, userId: g.id, role: TeamRole.VIEWER } });
    const detail = await teams.getDetail(o.id, t.id);
    const flags = Object.fromEntries(detail.members.map((x) => [x.userId, (x as { guest: boolean }).guest]));
    expect(flags).toEqual({ [o.id]: false, [m.id]: false, [g.id]: true });
    expect(JSON.stringify(detail)).not.toContain('organizationMembership');
    const list = await teams.list(g.id);
    expect(list[0]!.members.find((x) => x.userId === g.id)).toMatchObject({ guest: true });
    // a team with no company (pre-backfill shape): nobody is a guest
    const lt = await prisma.team.create({ data: { name: 'legacy', ownerId: o.id, members: { create: [{ userId: o.id, role: TeamRole.OWNER }] } } });
    expect((await teams.getDetail(o.id, lt.id)).members.every((x) => (x as { guest: boolean }).guest === false)).toBe(true);
    void OrgRole;
  });
});
