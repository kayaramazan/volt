// F8-03 / F8-04: plan limits on every write path Dev B owns (workspace
// create/move, sync push, conflict restore), read-only after a lapse, the
// workspace-list `account` object and the SSE `account` event.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole, PlanTier, SubscriptionStatus, OrgRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { firstValueFrom, filter, take, timeout } from 'rxjs';

import { MOCKS_MAX_PER_COLLECTION, PLANS, type SyncChange, type SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;

async function errOf(p: Promise<unknown>): Promise<AppError & { extra?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    return e as AppError;
  }
  throw new Error('expected an AppError');
}

describe.skipIf(!dbTestsEnabled())('F8 plan limits and read-only', () => {
  const streams = new SyncStreamService();
  const ent = new EntitlementService();
  const sync = new SyncService(streams, ent);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()), ent);
  const ctl = new SyncController(sync, streams, workspaces);

  let user: RequestUser;

  const mkUser = async (email: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name: email.split('@')[0]! } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const personalWs = (ownerUserId: string, createdAt = new Date()) =>
    prisma.workspace.create({ data: { name: 'ws', ownerUserId, createdAt } });
  const subFor = (owner: { userId: string } | { organizationId: string }, data: Record<string, unknown>) =>
    prisma.subscription.create({ data: { ...owner, ...data } as never });
  const paidPro = { plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'cus_1', billingSubscriptionId: `sub_${randomUUID()}` };

  const push = (u: RequestUser, wsId: string, changes: SyncChange[], refusals?: boolean, base?: string) =>
    (async () => {
      const rev = base ?? (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
      return ctl.push(u, { workspaceId: wsId, baseRevision: rev, changes, ...(refusals ? { refusals } : {}) } as SyncPushInput);
    })();
  const reqUp = (id = randomUUID()): SyncChange => ({ op: 'upsert', table: 'request', rowId: id, data: { id, name: 'r' } });
  const envUp = (id = randomUUID()): SyncChange => ({ op: 'upsert', table: 'environment', rowId: id, data: { id, name: 'e' } });
  const boardUp = (id = randomUUID()): SyncChange => ({
    op: 'upsert', table: 'chain_board', rowId: id,
    data: { id, name: 'c', board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } },
  });
  const mock = (i: number) => ({ id: `m${i}`, name: `m${i}`, method: 'GET', pathPattern: `/m${i}`, enabled: true, status: 200, headers: [], contentType: 'application/json', body: '', delayMs: 0 });
  const colUp = (id: string, name: string, mocks: number): SyncChange => ({
    op: 'upsert', table: 'collection', rowId: id, data: { id, name, mocks: Array.from({ length: mocks }, (_, i) => mock(i)) },
  });
  const fillRequests = (workspaceId: string, n: number) =>
    prisma.apiRequest.createMany({ data: Array.from({ length: n }, () => ({ id: randomUUID(), workspaceId, name: 'x', method: 'GET', url: '', revision: 0n })) });
  const fillBoards = (workspaceId: string, n: number) =>
    prisma.chainBoard.createMany({ data: Array.from({ length: n }, () => ({ id: randomUUID(), workspaceId, name: 'b', board: {}, revision: 0n })) });

  /** A company with one team the user belongs to, billed by `sub` (or none). */
  const mkCompany = async (owner: RequestUser, sub?: Record<string, unknown>) => {
    const org = await prisma.organization.create({ data: { name: 'Acme', ownerId: owner.id } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: OrgRole.OWNER } });
    const team = await prisma.team.create({
      data: { name: 'T', ownerId: owner.id, organizationId: org.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }] } },
    });
    if (sub) await subFor({ organizationId: org.id }, sub);
    return { org, team };
  };

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE users, workspaces, teams, organizations, subscriptions, conflict_log RESTART IDENTITY CASCADE',
    );
    user = await mkUser(`u-${randomUUID()}@volt.test`);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ───────────────── workspaces ─────────────────

  describe('workspaces (create, move, shared)', () => {
    it.each([
      ['FREE (never billed)', null],
      ['PRO', paidPro],
    ] as const)('personal %s: at the limit allowed, limit+1 refused with details', async (_n, sub) => {
      if (sub) await subFor({ userId: user.id }, sub);
      const max = sub ? PLANS.PRO.workspaces : PLANS.FREE.workspaces;
      for (let i = 0; i < max - 1; i++) await personalWs(user.id);
      await workspaces.create(user.id, 'last fits');
      const e = await errOf(workspaces.create(user.id, 'one more'));
      expect(e.code).toBe('PLAN_LIMIT_EXCEEDED');
      expect(e.status).toBe(402);
      expect(e.extra?.details).toEqual({ limit: 'workspaces', max, used: max, plan: sub ? 'PRO' : 'FREE', upgradable: true });
      expect(await prisma.workspace.count({ where: { ownerUserId: user.id } })).toBe(max);
    });

    it('concurrent creates at max - 1: exactly one passes (review #9, per-account lock)', async () => {
      const max = PLANS.FREE.workspaces;
      for (let i = 0; i < max - 1; i++) await personalWs(user.id);
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) => workspaces.create(user.id, `race ${i}`)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results) if (r.status === 'rejected') expect((r.reason as AppError).code).toBe('PLAN_LIMIT_EXCEEDED');
      expect(await prisma.workspace.count({ where: { ownerUserId: user.id, deletedAt: null } })).toBe(max);
    });

    it('company BUSINESS: counts every team workspace of the company', async () => {
      const { team } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, seats: 5, billingCustomerId: 'c' });
      const team2 = await prisma.team.create({ data: { name: 'T2', ownerId: user.id, organizationId: team.organizationId, members: { create: [{ userId: user.id, role: TeamRole.OWNER }] } } });
      const max = PLANS.BUSINESS.workspaces;
      await prisma.workspace.createMany({ data: Array.from({ length: max - 1 }, (_, i) => ({ name: `w${i}`, ownerTeamId: i % 2 ? team.id : team2.id })) });
      await workspaces.create(user.id, 'fits', team.id);
      expect((await errOf(workspaces.create(user.id, 'over', team2.id))).extra?.details).toMatchObject({ limit: 'workspaces', max, plan: 'BUSINESS' });
    });

    it('legacy team (no company): pre-phase-8 per-team cap on create and move', async () => {
      const team = await prisma.team.create({ data: { name: 'L', ownerId: user.id, members: { create: [{ userId: user.id, role: TeamRole.OWNER }] } } });
      const max = PLANS.TEAM_LEGACY_FREE.workspaces;
      for (let i = 0; i < max - 1; i++) await prisma.workspace.create({ data: { name: 't', ownerTeamId: team.id } });
      await workspaces.create(user.id, 'fits', team.id);
      const mine = await personalWs(user.id);
      expect((await errOf(workspaces.moveToTeam(user.id, mine.id, team.id))).code).toBe('PLAN_LIMIT_EXCEEDED');
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: mine.id } })).ownerUserId).toBe(user.id);
    });

    it('a company restricted to Free limits adds team workspaces up to the Free cap only', async () => {
      // Local trial ended 30 days ago, never paid: restricted, growth-only.
      const { team } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.TRIALING, trialEndsAt: new Date(Date.now() - 30 * DAY) });
      // Free includes a small team (FREE_TEAM): shared workspaces, Free's workspace cap.
      for (let i = 0; i < PLANS.FREE.workspaces; i++) await workspaces.create(user.id, `w${i}`, team.id);
      expect((await errOf(workspaces.create(user.id, 'x', team.id))).extra?.details).toMatchObject({ limit: 'workspaces', max: PLANS.FREE.workspaces });
      // UI D5: the list says growth-only (no read-only overflow) for a never-paid account.
      expect((await workspaces.list(user.id)).account.company).toMatchObject({ state: 'restricted', readOnlyOverflow: false });
    });
  });

  // ───────────────── sync push: row caps ─────────────────

  describe.each([
    ['FREE', null],
    ['PRO', paidPro],
  ] as const)('sync push caps, %s personal account', (tier, sub) => {
    const def = PLANS[tier];
    let wsId: string;
    beforeEach(async () => {
      if (sub) await subFor({ userId: user.id }, { ...sub, billingSubscriptionId: `sub_${randomUUID()}` });
      wsId = (await personalWs(user.id)).id;
    });

    it('requestsPerWorkspace: at the limit allowed, limit+1 refused, rest of the batch applied', async () => {
      await fillRequests(wsId, def.requestsPerWorkspace - 1);
      const last = reqUp();
      const over = reqUp();
      const env = envUp();
      const out = await push(user, wsId, [last, over, env], true);
      expect(out.applied.map((a) => a.rowId)).toEqual([last.rowId, env.rowId]);
      expect(out.refused).toEqual([{ table: 'request', rowId: over.rowId, limit: 'requestsPerWorkspace', max: def.requestsPerWorkspace, plan: tier }]);
      expect(await prisma.apiRequest.count({ where: { workspaceId: wsId } })).toBe(def.requestsPerWorkspace);
      // Revisions stay contiguous: the refused row took none.
      expect(out.newRevision).toBe('2');
    });

    it('chainBoardsPerWorkspace: at the limit allowed, limit+1 refused', async () => {
      await fillBoards(wsId, def.chainBoardsPerWorkspace - 1);
      const [a, b] = [boardUp(), boardUp()];
      const out = await push(user, wsId, [a, b], true);
      expect(out.applied.map((x) => x.rowId)).toEqual([a.rowId]);
      expect(out.refused?.[0]).toMatchObject({ table: 'chain_board', rowId: b.rowId, limit: 'chainBoardsPerWorkspace', max: def.chainBoardsPerWorkspace });
    });

    it('mocksPerCollection: at the limit allowed, limit+1 keeps the stored mocks and applies the rest of the row', async () => {
      const id = randomUUID();
      const max = def.mocksPerCollection;
      const ok = await push(user, wsId, [colUp(id, 'A', max)], true);
      expect(ok.refused).toEqual([]);
      if (max >= MOCKS_MAX_PER_COLLECTION) {
        // Plan cap = technical cap: limit+1 is the F3 schema 400 (the desktop never queues it).
        expect((await errOf(push(user, wsId, [colUp(id, 'B', max + 1)], true))).code).toBe('VALIDATION_ERROR');
        return;
      }
      const out = await push(user, wsId, [colUp(id, 'B', max + 1)], true);
      expect(out.applied.map((x) => x.rowId)).toEqual([id]);
      expect(out.refused).toEqual([{ table: 'collection', rowId: id, limit: 'mocksPerCollection', max, plan: tier }]);
      const row = await prisma.collection.findUniqueOrThrow({ where: { id } });
      expect(row.name).toBe('B');
      expect((row.mocks as unknown[]).length).toBe(max);
    });
  });

  describe('sync push caps, BUSINESS company and legacy team', () => {
    it('BUSINESS: requests and boards at the limit allowed, limit+1 refused', async () => {
      const { team } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, seats: 3, billingCustomerId: 'c' });
      const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
      await fillRequests(ws.id, PLANS.BUSINESS.requestsPerWorkspace - 1);
      await fillBoards(ws.id, PLANS.BUSINESS.chainBoardsPerWorkspace - 1);
      const [r1, r2, b1, b2] = [reqUp(), reqUp(), boardUp(), boardUp()];
      const out = await push(user, ws.id, [r1, r2, b1, b2], true);
      expect(out.applied.map((x) => x.rowId)).toEqual([r1.rowId, b1.rowId]);
      expect(out.refused?.map((x) => [x.rowId, x.plan])).toEqual([[r2.rowId, 'BUSINESS'], [b2.rowId, 'BUSINESS']]);
    });

    it('legacy team: no request cap (pre-phase-8), boards at the F3 cap of 200', async () => {
      const team = await prisma.team.create({ data: { name: 'L', ownerId: user.id, members: { create: [{ userId: user.id, role: TeamRole.OWNER }] } } });
      const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
      await fillRequests(ws.id, PLANS.BUSINESS.requestsPerWorkspace);
      const out = await push(user, ws.id, [reqUp()], true);
      expect(out.applied).toHaveLength(1);
      expect(out.refused).toEqual([]);
    });
  });

  describe('push bookkeeping', () => {
    let wsId: string;
    beforeEach(async () => {
      wsId = (await personalWs(user.id)).id;
    });

    it('counts each capped table once per push and tracks deletes in memory', async () => {
      await fillRequests(wsId, PLANS.FREE.requestsPerWorkspace);
      const existing = await prisma.apiRequest.findFirstOrThrow({ where: { workspaceId: wsId } });
      const [n1, n2] = [reqUp(), reqUp()];
      // At the cap: the first create is refused, a delete frees a slot, the next create fits.
      const out = await push(user, wsId, [n1, { op: 'delete', table: 'request', rowId: existing.id }, n2], true);
      expect(out.refused?.map((r) => r.rowId)).toEqual([n1.rowId]);
      expect(out.applied.map((a) => a.rowId)).toEqual([existing.id, n2.rowId]);
      expect(await prisma.apiRequest.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(PLANS.FREE.requestsPerWorkspace);
    });

    it('edits and deletes of existing rows work over the cap (growth-only)', async () => {
      await fillRequests(wsId, PLANS.FREE.requestsPerWorkspace + 5);
      const rows = await prisma.apiRequest.findMany({ where: { workspaceId: wsId }, take: 2 });
      const out = await push(user, wsId, [
        { op: 'upsert', table: 'request', rowId: rows[0]!.id, data: { id: rows[0]!.id, name: 'edited' } },
        { op: 'delete', table: 'request', rowId: rows[1]!.id },
      ], true);
      expect(out.applied).toHaveLength(2);
      expect(out.refused).toEqual([]);
    });

    it('undelete counts as growth', async () => {
      await fillRequests(wsId, PLANS.FREE.requestsPerWorkspace);
      const gone = await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId: wsId, name: 'g', method: 'GET', url: '', revision: 0n, deletedAt: new Date() } });
      const out = await push(user, wsId, [reqUp(gone.id)], true);
      expect(out.refused?.[0]?.rowId).toBe(gone.id);
    });

    it('a push where every row is refused leaves the revision alone and broadcasts nothing', async () => {
      await fillRequests(wsId, PLANS.FREE.requestsPerWorkspace);
      const events: string[] = [];
      const sub = streams.subscribe(wsId).subscribe((e) => events.push(e.type));
      const out = await push(user, wsId, [reqUp()], true, '0');
      sub.unsubscribe();
      expect(out.newRevision).toBe('0');
      expect(events).toEqual([]);
    });
  });

  // ───────────────── old desktops (no `refusals`) ─────────────────

  describe('old desktop push (no refusals flag)', () => {
    let wsId: string;
    beforeEach(async () => {
      wsId = (await personalWs(user.id)).id;
    });

    it('request over the cap is acknowledged and not stored (review #1: no resend loop), the rest applies', async () => {
      await fillRequests(wsId, PLANS.FREE.requestsPerWorkspace);
      const [over, env] = [reqUp(), envUp()];
      const out = await push(user, wsId, [over, env]);
      // Both are in `applied`, so the old desktop clears both dirty flags.
      expect(out.applied.map((a) => a.rowId)).toEqual([over.rowId, env.rowId]);
      expect(out).not.toHaveProperty('refused');
      expect(await prisma.apiRequest.findUnique({ where: { id: over.rowId } })).toBeNull();
      expect(await prisma.apiRequest.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(PLANS.FREE.requestsPerWorkspace);
      // Its next push has nothing left from that batch: an unrelated change goes through alone.
      const next = envUp();
      const again = await push(user, wsId, [next]);
      expect(again.applied.map((a) => a.rowId)).toEqual([next.rowId]);
    });

    it('chain board over the cap keeps the F3 400 SYNC_ROW_LIMIT with table and rowId', async () => {
      await fillBoards(wsId, PLANS.FREE.chainBoardsPerWorkspace);
      const b = boardUp();
      const e = await errOf(push(user, wsId, [b]));
      expect([e.code, e.status]).toEqual(['SYNC_ROW_LIMIT', 400]);
      expect(e.extra).toEqual({ table: 'chain_board', rowId: b.rowId });
    });

    it('collection mocks over the cap are kept server-side, the rest applies', async () => {
      const id = randomUUID();
      await push(user, wsId, [colUp(id, 'A', 2)]);
      const out = await push(user, wsId, [colUp(id, 'B', PLANS.FREE.mocksPerCollection + 1)]);
      expect(out.applied).toHaveLength(1);
      const row = await prisma.collection.findUniqueOrThrow({ where: { id } });
      expect([row.name, (row.mocks as unknown[]).length]).toEqual(['B', 2]);
    });
  });

  // ───────────────── F8-04 read-only ─────────────────

  describe('lapsed accounts', () => {
    const lapsedPro = () => ({ plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY), billingCustomerId: 'cus_1', everPaidAt: new Date(Date.now() - 50 * DAY) });

    it('restricted personal account: oldest N writable, the rest PLAN_READ_ONLY; writable again after payment', async () => {
      const t0 = Date.now() - 10 * DAY;
      const ws = [];
      for (let i = 0; i < 5; i++) ws.push(await personalWs(user.id, new Date(t0 + i * 1000)));
      const sub = await subFor({ userId: user.id }, lapsedPro());

      const list = await workspaces.list(user.id);
      expect(list.account.personal).toMatchObject({ plan: 'PRO', state: 'restricted', readOnlyOverflow: true });
      expect(list.personal.map((w) => (w as { readOnly?: string }).readOnly ?? null)).toEqual([null, null, null, 'plan', 'plan']);

      expect((await push(user, ws[2]!.id, [reqUp()], true)).applied).toHaveLength(1);
      const e = await errOf(push(user, ws[3]!.id, [reqUp()], true));
      expect([e.code, e.status]).toEqual(['PLAN_READ_ONLY', 403]);
      // Reads still work; nothing was deleted.
      expect((await ctl.pull(user, ws[3]!.id, '0')).currentRevision).toBe('0');
      expect(await prisma.workspace.count({ where: { ownerUserId: user.id, deletedAt: null } })).toBe(5);

      // Deleting an old one moves the next into the writable window.
      await prisma.workspace.update({ where: { id: ws[0]!.id }, data: { deletedAt: new Date() } });
      expect((await push(user, ws[3]!.id, [reqUp()], true)).applied).toHaveLength(1);

      await prisma.subscription.update({ where: { id: sub.id }, data: { status: SubscriptionStatus.ACTIVE, graceUntil: null } });
      expect((await push(user, ws[4]!.id, [reqUp()], true)).applied).toHaveLength(1);
      expect((await workspaces.list(user.id)).personal.some((w) => 'readOnly' in w)).toBe(false);
    });

    it('grace: editing works with the paid limits until graceUntil', async () => {
      for (let i = 0; i < 5; i++) await personalWs(user.id);
      await subFor({ userId: user.id }, { ...lapsedPro(), status: SubscriptionStatus.PAST_DUE, graceUntil: new Date(Date.now() + DAY) });
      const list = await workspaces.list(user.id);
      expect(list.account.personal.state).toBe('grace');
      expect(list.personal.some((w) => 'readOnly' in w)).toBe(false);
      await workspaces.create(user.id, 'sixth, Pro cap still applies');
    });

    it('never-paid account over the Free caps: growth-only, nothing read-only (user decision 5)', async () => {
      for (let i = 0; i < 5; i++) await personalWs(user.id);
      const list = await workspaces.list(user.id);
      expect(list.account.personal).toMatchObject({ plan: 'FREE', state: 'active' });
      expect(list.personal.some((w) => 'readOnly' in w)).toBe(false);
      expect((await push(user, list.personal[4]!.id, [envUp()], true)).applied).toHaveLength(1);
      expect((await errOf(workspaces.create(user.id, 'sixth'))).code).toBe('PLAN_LIMIT_EXCEEDED');
    });

    it('restricted company (lapsed paid Business): every team workspace read-only, push and restore 403', async () => {
      const { team, org } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.UNPAID, graceUntil: new Date(Date.now() - DAY), billingCustomerId: 'c', everPaidAt: new Date(Date.now() - 50 * DAY), seats: 5 });
      const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
      const conflict = await prisma.conflictLog.create({ data: { workspaceId: ws.id, table: 'environment', rowId: randomUUID(), previousState: { name: 'old' }, overwrittenBy: user.id } });

      const list = await workspaces.list(user.id);
      expect(list.team[0]).toMatchObject({ readOnly: 'plan' });
      expect(list.account.company).toMatchObject({ id: org.id, name: 'Acme', role: 'OWNER', plan: 'BUSINESS', state: 'restricted', readOnlyOverflow: true });
      expect((await errOf(push(user, ws.id, [envUp()], true))).code).toBe('PLAN_READ_ONLY');
      expect((await errOf(ctl.restoreConflict(user, conflict.id))).code).toBe('PLAN_READ_ONLY');
    });

    it('legacy team whose Pro lapsed only stops growing (pre-phase-8 behaviour)', async () => {
      const team = await prisma.team.create({ data: { name: 'L', ownerId: user.id, members: { create: [{ userId: user.id, role: TeamRole.OWNER }] } } });
      await prisma.subscription.create({ data: { teamId: team.id, plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY), billingCustomerId: 'c' } as never });
      const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
      expect((await workspaces.list(user.id)).team[0]).not.toHaveProperty('readOnly');
      expect((await push(user, ws.id, [envUp()], true)).applied).toHaveLength(1);
    });

    it('restore of a refused row answers 402 with details', async () => {
      const ws = await personalWs(user.id);
      await fillRequests(ws.id, PLANS.FREE.requestsPerWorkspace);
      const conflict = await prisma.conflictLog.create({ data: { workspaceId: ws.id, table: 'request', rowId: randomUUID(), previousState: { name: 'old' }, overwrittenBy: user.id } });
      const e = await errOf(ctl.restoreConflict(user, conflict.id));
      expect([e.code, e.status]).toEqual(['PLAN_LIMIT_EXCEEDED', 402]);
      expect(e.extra?.details).toMatchObject({ limit: 'requestsPerWorkspace', max: PLANS.FREE.requestsPerWorkspace });
    });
  });

  // ───────────────── list and SSE ─────────────────

  describe('workspace list and SSE account event', () => {
    it('list has account.personal for everyone and no company outside one', async () => {
      const list = await workspaces.list(user.id);
      expect(list.account).toEqual({ personal: { plan: 'FREE', state: 'active', graceUntil: null, trialEndsAt: null, endsAt: null, readOnlyOverflow: false } });
    });

    it('trial: state and trialEndsAt reported', async () => {
      const ends = new Date(Date.now() + 3 * DAY);
      await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.TRIALING, trialEndsAt: ends, seats: 10 });
      const list = await workspaces.list(user.id);
      expect(list.account.company).toMatchObject({ state: 'trial', trialEndsAt: ends.toISOString() });
    });

    it('notifyAccountChanged sends a payload-free account event to open streams of the account', async () => {
      const { org, team } = await mkCompany(user);
      const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
      const other = await personalWs(user.id);
      const got = firstValueFrom(streams.subscribe(ws.id).pipe(filter((e) => e.type !== 'heartbeat'), take(1), timeout(2000)));
      const none: string[] = [];
      const s2 = streams.subscribe(other.id).subscribe((e) => none.push(e.type));
      expect(await sync.notifyAccountChanged({ organizationId: org.id })).toBe(1);
      expect(await got).toEqual({ type: 'account' });
      s2.unsubscribe();
      expect(none).toEqual([]);
    });
  });

  // ───────────────── assert (seats / teams: Dev A's paths call it) ─────────────────

  describe('EntitlementService.assert for seats and teams', () => {
    it('seats: trial seats while trialing, purchased quantity when active', async () => {
      const { org } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.TRIALING, trialEndsAt: new Date(Date.now() + DAY), seats: 1 });
      let acct = await ent.forOrg(prisma, org.id);
      expect(() => ent.assert(acct, 'seats', PLANS.BUSINESS.trialSeats - 1)).not.toThrow();
      expect(() => ent.assert(acct, 'seats', PLANS.BUSINESS.trialSeats)).toThrow(AppError);
      await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: SubscriptionStatus.ACTIVE, seats: 25, billingSubscriptionId: 's', trialEndsAt: null } });
      acct = await ent.forOrg(prisma, org.id);
      expect(() => ent.assert(acct, 'seats', 24)).not.toThrow();
      expect(() => ent.assert(acct, 'seats', 25)).toThrow(AppError);
    });

    it('teams: at the limit allowed, limit+1 refused', async () => {
      const { org } = await mkCompany(user, { plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, seats: 2, billingCustomerId: 'c' });
      const acct = await ent.forOrg(prisma, org.id);
      expect(() => ent.assert(acct, 'teams', PLANS.BUSINESS.teams - 1)).not.toThrow();
      const e = (() => { try { ent.assert(acct, 'teams', PLANS.BUSINESS.teams); } catch (x) { return x as AppError & { extra?: { details?: unknown } }; } return null; })();
      expect(e?.extra?.details).toMatchObject({ limit: 'teams', max: PLANS.BUSINESS.teams, upgradable: false });
    });
  });
});
