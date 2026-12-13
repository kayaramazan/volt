// F6 QA (functional tester): adversarial folder-ACL attempts. DB-backed (pnpm test:db).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import type { SyncChange, SyncPushInput, SyncPushOutput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F6 QA: folder ACL adversarial', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);

  let owner: RequestUser;
  let ann: RequestUser;
  let bob: RequestUser;
  let vic: RequestUser;
  let wsId: string;
  let teamId: string;
  const F = randomUUID(); // locked [ann]
  const G = randomUUID(); // child of F, locked [] (owner only)
  const K = randomUUID(); // child of G, no rule
  const H = randomUUID(); // unlocked root folder
  const RF = randomUUID();
  const RG = randomUUID();
  const RK = randomUUID();
  const RH = randomUUID();

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
  const push = async (u: RequestUser, changes: SyncChange[]): Promise<SyncPushOutput> =>
    ctl.push(u, { workspaceId: wsId, baseRevision: await cur(), changes, refusals: true } as SyncPushInput);
  const req = (id: string, collectionId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'request', rowId: id, data: { id, collectionId, name: 'R', method: 'GET', url: 'https://a.test', ...data },
  });
  const col = (id: string, parentId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'collection', rowId: id, data: { id, parentId, name: 'C', ...data },
  });
  const del = (table: 'request' | 'collection', id: string): SyncChange => ({ op: 'delete', table, rowId: id });
  const editorsOf = async (id: string) =>
    (await prisma.$queryRaw<Array<{ editors: string[] | null }>>`SELECT editors::text[] AS editors FROM collections WHERE id = ${id}::uuid`)[0]!.editors;
  const setRule = (id: string, editors: string[] | null, u = owner) =>
    ctl.folderAccess(u, { workspaceId: wsId, collectionId: id, editors } as never);
  const refused = (o: SyncPushOutput) => (o.refused ?? []).map((r) => r.rowId).sort();
  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions CASCADE');
    owner = await mkUser('Owner');
    ann = await mkUser('Ann');
    bob = await mkUser('Bob');
    vic = await mkUser('Vic');
    const t = await prisma.team.create({
      data: {
        name: 'Biz', ownerId: owner.id,
        members: { create: [{ userId: owner.id, role: TeamRole.OWNER }, { userId: ann.id, role: TeamRole.EDITOR }, { userId: bob.id, role: TeamRole.EDITOR }, { userId: vic.id, role: TeamRole.VIEWER }] },
      },
    });
    teamId = t.id;
    await prisma.subscription.create({ data: { teamId, ...business() } as never });
    wsId = (await prisma.workspace.create({ data: { name: 'ws', ownerTeamId: teamId } })).id;
    await push(owner, [col(F, null), col(G, F), col(K, G), col(H, null), req(RF, F), req(RG, G), req(RK, K), req(RH, H)]);
    await setRule(F, [ann.id]);
    await setRule(G, []);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('a non-listed editor cannot move a request out of, or into, a locked folder', async () => {
    expect(refused(await push(bob, [req(RF, H)]))).toEqual([RF]);
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).collectionId).toBe(F);
    expect(refused(await push(bob, [req(RH, F)]))).toEqual([RH]);
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RH } })).collectionId).toBe(H);
  });

  it('nested lock: a member listed on the parent but not on the nested folder is refused; owner passes', async () => {
    expect(refused(await push(ann, [req(RG, G, { name: 'x' }), req(RK, K, { name: 'x' })]))).toEqual([RG, RK].sort());
    expect(refused(await push(ann, [req(RF, F, { name: 'ok' })]))).toEqual([]);
    expect(refused(await push(owner, [req(RK, K, { name: 'owner' })]))).toEqual([]);
  });

  it('cannot escape a lock by moving a folder (rename/move/delete/undelete of locked and nested folders)', async () => {
    const o = await push(bob, [col(G, H), col(K, H), col(F, null, { name: 'new' }), del('collection', K), del('collection', F)]);
    expect([...new Set(refused(o))]).toEqual([F, G, K].sort());
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: G } })).parentId).toBe(F);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: K } })).deletedAt).toBeNull();
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).deletedAt).toBeNull();
  });

  it('cannot move an unlocked folder under a locked one, nor create a folder inside it', async () => {
    expect(refused(await push(bob, [col(H, F)]))).toEqual([H]);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: H } })).parentId).toBeNull();
    const n = randomUUID();
    expect(refused(await push(bob, [col(n, K)]))).toEqual([n]);
    expect(await prisma.collection.count({ where: { id: n } })).toBe(0);
  });

  it('deleting an unlocked ancestor of a locked folder is refused (and everything below survives)', async () => {
    const P = randomUUID();
    const L2 = randomUUID();
    await push(owner, [col(P, null), col(L2, P), req(randomUUID(), L2)]);
    await setRule(L2, [ann.id]);
    expect(refused(await push(bob, [del('collection', P)]))).toEqual([P]);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: P } })).deletedAt).toBeNull();
    // ann is on L2 but P itself is unlocked, so she may delete P
    expect(refused(await push(ann, [del('collection', P)]))).toEqual([]);
  });

  it('pushing `editors` never sets, clears or alters a rule (create, update, any role)', async () => {
    const n = randomUUID();
    await push(bob, [col(H, null, { editors: [bob.id] }), col(n, null, { editors: [bob.id] })]);
    expect(await editorsOf(H)).toBeNull();
    expect(await editorsOf(n)).toBeNull();
    await push(ann, [col(F, null, { editors: null }), col(F, null, { editors: [ann.id, bob.id] })]);
    expect(await editorsOf(F)).toEqual([ann.id]);
    await push(owner, [col(F, null, { editors: [] }), col(H, null, { editors: [owner.id] })]);
    expect(await editorsOf(F)).toEqual([ann.id]);
    expect(await editorsOf(H)).toBeNull();
    // a delete followed by an undelete push keeps the rule too
    await push(owner, [del('collection', F)]);
    await push(owner, [col(F, null, { editors: null })]);
    expect(await editorsOf(F)).toEqual([ann.id]);
  });

  it('PUT folder-access: EDITOR, VIEWER, non-member and an unlisted/revoked user are refused; rule unchanged', async () => {
    for (const u of [ann, bob, vic]) {
      expect(await errOf(setRule(H, [u.id], u))).toMatchObject({ status: 403 });
      expect(await errOf(setRule(F, null, u))).toMatchObject({ status: 403 });
    }
    const stranger = await mkUser('Stranger');
    expect((await errOf(setRule(H, [], stranger)))!.status).toBe(404);
    expect(await editorsOf(H)).toBeNull();
    expect(await editorsOf(F)).toEqual([ann.id]);
  });

  it('PUT folder-access: Pro-plan team and personal Free/Pro workspaces cannot set a rule (clearing still works)', async () => {
    await prisma.subscription.updateMany({ where: { teamId }, data: { plan: PlanTier.PRO } });
    expect(await errOf(setRule(H, [ann.id]))).toMatchObject({ status: 402, code: 'PLAN_LIMIT_EXCEEDED' });
    expect(await editorsOf(H)).toBeNull();
    const personal = await prisma.workspace.create({ data: { name: 'mine', ownerUserId: owner.id } });
    const pc = randomUUID();
    await prisma.collection.create({ data: { id: pc, workspaceId: personal.id, name: 'c', revision: 1n } });
    const e = await errOf(ctl.folderAccess(owner, { workspaceId: personal.id, collectionId: pc, editors: [owner.id] } as never));
    expect(e).not.toBeNull();
    expect([400, 402, 403, 404, 422]).toContain(e!.status);
    expect(await editorsOf(pc)).toBeNull();
    await prisma.subscription.create({ data: { userId: owner.id, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c2', billingSubscriptionId: 's2', everPaidAt: new Date() } as never });
    const e2 = await errOf(ctl.folderAccess(owner, { workspaceId: personal.id, collectionId: pc, editors: [owner.id] } as never));
    expect(e2).not.toBeNull();
    expect(await editorsOf(pc)).toBeNull();
  });

  it('a VIEWER push is rejected outright, locked folder or not', async () => {
    expect(await errOf(push(vic, [req(RH, H, { name: 'v' })]))).toMatchObject({ status: 403 });
    expect(await errOf(push(vic, [req(RF, F, { name: 'v' })]))).toMatchObject({ status: 403 });
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RH } })).name).toBe('R');
  });

  it('a revoked member is refused (push, restore, folder-access); a stale listing grants nothing', async () => {
    await prisma.teamMember.deleteMany({ where: { teamId, userId: ann.id } });
    expect((await errOf(push(ann, [req(RF, F, { name: 'x' })])))!.status).toBeGreaterThanOrEqual(403);
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('R');
    expect((await errOf(setRule(F, null, ann)))!.status).toBeGreaterThanOrEqual(403);
    // member re-added as VIEWER while still listed: write stays impossible
    await prisma.teamMember.create({ data: { teamId, userId: ann.id, role: TeamRole.VIEWER } });
    expect(await errOf(push(ann, [req(RF, F, { name: 'x' })]))).toMatchObject({ status: 403 });
  });

  it('a user removed from the team but still listed is dropped as editor when re-added as EDITOR? (listing survives; documents behaviour)', async () => {
    await prisma.teamMember.deleteMany({ where: { teamId, userId: ann.id } });
    await prisma.teamMember.create({ data: { teamId, userId: ann.id, role: TeamRole.EDITOR } });
    // Stale id in `editors` revives on re-join. Not a bypass by itself (owner re-added her), recorded only.
    const o = await push(ann, [req(RF, F, { name: 'back' })]);
    expect(Array.isArray(o.refused)).toBe(true);
  });

  it('writes into a soft-deleted locked folder are still refused', async () => {
    await push(owner, [del('collection', K), del('collection', G), del('collection', F)]);
    const id = randomUUID();
    expect(refused(await push(bob, [req(id, F)]))).toEqual([id]);
    expect(refused(await push(bob, [req(randomUUID(), K)])).length).toBe(1);
  });

  it('batch tricks: reparent-then-write and create-then-move in one push do not unlock', async () => {
    const a = randomUUID();
    const r = randomUUID();
    const o = await push(bob, [col(a, H), col(G, a), req(r, G), col(F, a), req(RF, a)]);
    expect(refused(o)).toEqual(expect.arrayContaining([G, r, F]));
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: G } })).parentId).toBe(F);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).parentId).toBeNull();
    expect(await prisma.apiRequest.count({ where: { id: r } })).toBe(0);
    // RF -> a (an unlocked folder bob just made) leaves F: needs old chain
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).collectionId).toBe(F);
  });

  it('two clients: the owner locks a folder while an editor pushes into it', async () => {
    const T = randomUUID();
    await push(owner, [col(T, null)]);
    const baseBob = await cur();
    // bob prepared his push against the old state; owner locks first, then bob's (stale-base) push lands
    await setRule(T, [ann.id]);
    const id = randomUUID();
    // stale base: the server demands pull-then-retry (409), then the retry is refused by the lock
    expect(await errOf(ctl.push(bob, { workspaceId: wsId, baseRevision: baseBob, changes: [req(id, T, { name: 'late' })], refusals: true } as SyncPushInput))).toMatchObject({ status: 409 });
    expect(refused(await push(bob, [req(id, T, { name: 'late' })]))).toEqual([id]);
    expect(await prisma.apiRequest.count({ where: { id } })).toBe(0);
  });

  it('two clients racing: either the write precedes the lock (lower revision) or is refused, never after', async () => {
    for (let i = 0; i < 8; i++) {
      const T = randomUUID();
      await push(owner, [col(T, null)]);
      const id = randomUUID();
      const [, o] = await Promise.all([
        setRule(T, [ann.id]),
        push(bob, [req(id, T, { name: 'race' })]).catch(async () => push(bob, [req(id, T, { name: 'race' })])),
      ]);
      const row = await prisma.apiRequest.findUnique({ where: { id } });
      const lock = await prisma.changeLog.findFirst({ where: { workspaceId: wsId, rowId: T, fields: { has: 'editors' } } as never });
      if (row) {
        expect(refused(o)).toEqual([]);
        if (lock) expect(row.revision < (lock as { revision: bigint }).revision).toBe(true);
      } else {
        expect(refused(o)).toEqual([id]);
      }
    }
  });
});
