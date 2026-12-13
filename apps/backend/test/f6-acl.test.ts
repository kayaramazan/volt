// F6-02 folder permissions (docs/decisions/F6.md): every write path, the
// `editors` column, PUT /sync/folder-access, pull wire, downgrade. DB-backed:
// only runs under `pnpm test:db` (throwaway container).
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
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500, extra: undefined }),
  );

describe.skipIf(!dbTestsEnabled())('F6-02 folder permissions', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);

  let owner: RequestUser;
  let ann: RequestUser; // EDITOR, listed on the locked folders
  let bob: RequestUser; // EDITOR, not listed
  let vic: RequestUser; // VIEWER
  let wsId: string;
  let teamId: string;
  // folders: F (locked: ann) > G (no rule); P (unlocked) > L (locked: ann); H (unlocked)
  const F = randomUUID();
  const G = randomUUID();
  const P = randomUUID();
  const L = randomUUID();
  const H = randomUUID();
  const RF = randomUUID(); // request in F
  const RG = randomUUID(); // request in G
  const RH = randomUUID(); // request in H

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
  const push = async (u: RequestUser, changes: SyncChange[], refusals = true): Promise<SyncPushOutput> =>
    ctl.push(u, { workspaceId: wsId, baseRevision: await cur(), changes, ...(refusals ? { refusals } : {}) } as SyncPushInput);
  const req = (id: string, collectionId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'request', rowId: id,
    data: { id, collectionId, name: 'R', method: 'GET', url: 'https://a.test', ...data },
  });
  const col = (id: string, parentId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'collection', rowId: id, data: { id, parentId, name: 'C', ...data },
  });
  const del = (table: 'request' | 'collection', id: string): SyncChange => ({ op: 'delete', table, rowId: id });
  const editorsOf = async (id: string) =>
    (await prisma.$queryRaw<Array<{ editors: string[] | null }>>`SELECT editors::text[] AS editors FROM collections WHERE id = ${id}::uuid`)[0]!.editors;
  const setRule = (id: string, editors: string[] | null) =>
    ctl.folderAccess(owner, { workspaceId: wsId, collectionId: id, editors } as never);
  const refusedIds = (o: SyncPushOutput) => (o.refused ?? []).map((r) => r.rowId).sort();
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
    // Seed through the owner's push (the real path), then lock.
    await push(owner, [col(F, null), col(G, F), col(P, null), col(L, P), col(H, null), req(RF, F), req(RG, G), req(RH, H)]);
    await setRule(F, [ann.id]);
    await setRule(L, [ann.id]);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('regression: no rule means no change', () => {
    it('a workspace without any rule behaves as before (no refusals, any editor writes)', async () => {
      await setRule(F, null);
      await setRule(L, null);
      const out = await push(bob, [req(RF, F, { name: 'bob' }), col(F, null, { name: 'renamed' }), del('request', RG)]);
      expect(out.refused).toEqual([]);
      expect(out.applied).toHaveLength(3);
    });

    it('rows outside locked folders stay writable for everyone with the editor role', async () => {
      const out = await push(bob, [req(RH, H, { name: 'x' }), req(randomUUID(), null), col(randomUUID(), H)]);
      expect(out.refused).toEqual([]);
      expect(out.applied).toHaveLength(3);
    });

    it('a personal workspace never loads rules', async () => {
      const w = await prisma.workspace.create({ data: { name: 'mine', ownerUserId: bob.id } });
      const out = await sync.push(bob.id, w.id, '0', [req(randomUUID(), null) as SyncChange], { refusals: true });
      expect(out.refused).toEqual([]);
    });
  });

  describe('request writes', () => {
    it('refuses an edit in a locked folder and returns the server row; nothing is written', async () => {
      const out = await push(bob, [req(RF, F, { name: 'hacked' })]);
      expect(out.applied).toEqual([]);
      expect(out.refused).toHaveLength(1);
      expect(out.refused![0]).toMatchObject({ table: 'request', rowId: RF, limit: 'folderReadOnly', max: 0 });
      expect(out.refused![0]!.current).toMatchObject({ id: RF, collectionId: F, name: 'R' });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('R');
    });

    it('lets a listed member and the owner write; ancestors apply to subfolders', async () => {
      expect((await push(ann, [req(RF, F, { name: 'ann' })])).refused).toEqual([]);
      expect((await push(owner, [req(RF, F, { name: 'owner' })])).refused).toEqual([]);
      expect(refusedIds(await push(bob, [req(RG, G, { name: 'bob' })]))).toEqual([RG]); // G inherits F
      expect((await push(ann, [req(RG, G, { name: 'ann' })])).refused).toEqual([]);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RG } })).name).toBe('ann');
    });

    it('creating a request in a locked folder is refused with deleted:true (the server has no row)', async () => {
      const id = randomUUID();
      const out = await push(bob, [req(id, G)]);
      expect(out.refused![0]).toMatchObject({ rowId: id, limit: 'folderReadOnly', deleted: true });
      expect(await prisma.apiRequest.count({ where: { id } })).toBe(0);
    });

    it('moves are checked on the old and the new folder', async () => {
      expect(refusedIds(await push(bob, [req(RF, H)]))).toEqual([RF]); // out of F
      expect(refusedIds(await push(bob, [req(RH, F)]))).toEqual([RH]); // into F
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).collectionId).toBe(F);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RH } })).collectionId).toBe(H);
      // ann is listed on F but moving into L needs L too (she is listed there as well)
      expect((await push(ann, [req(RF, H)])).refused).toEqual([]);
      // a folder-less push that omits collectionId moves the row to the root: also checked
      expect(refusedIds(await push(bob, [{ op: 'upsert', table: 'request', rowId: RG, data: { id: RG, name: 'R', method: 'GET', url: 'u' } }]))).toEqual([RG]);
    });

    it('deleting is refused in a locked folder, allowed elsewhere', async () => {
      expect(refusedIds(await push(bob, [del('request', RF)]))).toEqual([RF]);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).deletedAt).toBeNull();
      expect((await push(bob, [del('request', RH)])).refused).toEqual([]);
      expect((await push(ann, [del('request', RF)])).refused).toEqual([]);
    });

    it('a refused row does not stop the rest of the batch and takes no revision', async () => {
      const before = BigInt(await cur());
      const out = await push(bob, [req(RF, F, { name: 'no' }), req(RH, H, { name: 'yes' })]);
      expect(out.applied.map((a) => a.rowId)).toEqual([RH]);
      expect(BigInt(out.newRevision)).toBe(before + 1n);
    });
  });

  describe('collection writes', () => {
    it('refuses rename, edit and undelete of a locked folder and returns the server row with editors', async () => {
      const out = await push(bob, [col(F, null, { name: 'mine' })]);
      expect(out.refused![0]).toMatchObject({ table: 'collection', rowId: F, limit: 'folderReadOnly' });
      expect(out.refused![0]!.current).toMatchObject({ id: F, editors: [ann.id] });
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).name).toBe('C');
      expect((await push(ann, [col(F, null, { name: 'ann' })])).refused).toEqual([]);
    });

    it('create and move into a locked folder need that folder; moving out needs the old chain', async () => {
      const fresh = randomUUID();
      expect(refusedIds(await push(bob, [col(fresh, F)]))).toEqual([fresh]);
      expect(await prisma.collection.count({ where: { id: fresh } })).toBe(0);
      expect(refusedIds(await push(bob, [col(H, F)]))).toEqual([H]); // H into F
      expect(refusedIds(await push(bob, [col(G, null)]))).toEqual([G]); // G out of F
      expect(refusedIds(await push(bob, [col(L, null)]))).toEqual([L]); // L itself is locked
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: G } })).parentId).toBe(F);
      expect((await push(bob, [col(randomUUID(), H)])).refused).toEqual([]);
    });

    it('a new folder created and filled in the same push is checked against its parent', async () => {
      const nf = randomUUID();
      const nr = randomUUID();
      const out = await push(ann, [col(nf, F), req(nr, nf)]);
      expect(out.refused).toEqual([]);
      const out2 = await push(bob, [col(randomUUID(), H), req(randomUUID(), H)]);
      expect(out2.refused).toEqual([]);
    });

    it('deleting a folder needs its own chain', async () => {
      expect(refusedIds(await push(bob, [del('collection', F)]))).toEqual([F]);
      expect(refusedIds(await push(bob, [del('collection', G)]))).toEqual([G]);
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).deletedAt).toBeNull();
      expect((await push(ann, [del('collection', G)])).refused).toEqual([]);
    });

    it('deleting an unlocked parent is refused while it holds a locked descendant', async () => {
      expect(refusedIds(await push(bob, [del('collection', P)]))).toEqual([P]);
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: P } })).deletedAt).toBeNull();
      // deeper: a locked folder two levels below
      const mid = randomUUID();
      await push(owner, [col(mid, P), col(L, mid)]);
      expect(refusedIds(await push(bob, [del('collection', P)]))).toEqual([P]);
      // ann is on L but P itself is unlocked: she may delete it
      expect((await push(ann, [del('collection', P)])).refused).toEqual([]);
    });
  });

  describe('`editors` is never writable through a push', () => {
    it('a listed editor cannot change, clear or add a rule', async () => {
      await push(ann, [col(F, null, { editors: null }), col(L, P, { editors: [bob.id] }), col(H, null, { editors: [bob.id] }), col(randomUUID(), null, { editors: [] })]);
      expect(await editorsOf(F)).toEqual([ann.id]);
      expect(await editorsOf(L)).toEqual([ann.id]);
      expect(await editorsOf(H)).toBeNull();
    });

    it('the owner cannot set it through a push either (only PUT /sync/folder-access)', async () => {
      await push(owner, [col(H, null, { editors: [bob.id] }), col(F, null, { editors: [] })]);
      expect(await editorsOf(H)).toBeNull();
      expect(await editorsOf(F)).toEqual([ann.id]);
    });

    it('delete and undelete keep the rule', async () => {
      await push(ann, [del('collection', F)]);
      expect(await editorsOf(F)).toEqual([ann.id]);
      expect(refusedIds(await push(bob, [col(F, null)]))).toEqual([F]); // undelete refused for bob
      await push(ann, [col(F, null)]);
      expect(await editorsOf(F)).toEqual([ann.id]);
    });

    it('a restored or re-created folder keeps `editors` (history restore is content only)', async () => {
      const before = BigInt(await cur());
      await push(ann, [col(F, null, { name: 'v2' })]);
      await history.restore(owner.id, wsId, 'collection', F, (before).toString());
      expect(await editorsOf(F)).toEqual([ann.id]);
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).name).toBe('C');
    });
  });

  describe('restore paths', () => {
    it('history restore of a row in a locked folder is refused for non-listed members (403 FOLDER_READ_ONLY)', async () => {
      const mark = BigInt(await cur());
      await push(ann, [req(RF, F, { name: 'newer' })]);
      expect(await errOf(history.restore(bob.id, wsId, 'request', RF, mark.toString()))).toEqual({ code: 'FOLDER_READ_ONLY', status: 403 });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('newer');
      await history.restore(ann.id, wsId, 'request', RF, mark.toString());
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('R');
    });

    it('conflict restore goes through the same check', async () => {
      const prev = { id: RF, collectionId: F, name: 'old', method: 'GET', url: 'u' };
      expect(await errOf(sync.restoreRow(bob.id, wsId, 'request', RF, prev))).toEqual({ code: 'FOLDER_READ_ONLY', status: 403 });
      await sync.restoreRow(ann.id, wsId, 'request', RF, prev);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('old');
    });

    it('restoring a deleted request back into a locked folder is refused', async () => {
      await push(ann, [del('request', RF)]);
      expect(await errOf(sync.restoreRow(bob.id, wsId, 'request', RF, { id: RF, collectionId: F, name: 'x', method: 'GET', url: 'u' }))).toEqual({ code: 'FOLDER_READ_ONLY', status: 403 });
    });
  });

  describe('older desktops (no `refusals`)', () => {
    it('get the 400 SYNC_ROW_LIMIT {table,rowId} they park; nothing is written', async () => {
      const e = await errOf(push(bob, [req(RF, F, { name: 'old-desktop' })], false));
      expect(e).toMatchObject({ code: 'SYNC_ROW_LIMIT', status: 400, extra: { table: 'request', rowId: RF } });
      const e2 = await errOf(push(bob, [del('collection', F)], false));
      expect(e2).toMatchObject({ code: 'SYNC_ROW_LIMIT', extra: { table: 'collection', rowId: F } });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).name).toBe('R');
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: F } })).deletedAt).toBeNull();
      // the rest of the batch lands once the client drops the parked row
      expect((await push(bob, [req(RH, H, { name: 'ok' })], false)).applied).toHaveLength(1);
    });

    it('refused[].current carries revision and updatedBy for new desktops', async () => {
      const out = await push(bob, [req(RF, F, { name: 'x' })]);
      const cur = out.refused![0]!.current as Record<string, unknown>;
      expect(cur.revision).toBe((await prisma.apiRequest.findUniqueOrThrow({ where: { id: RF } })).revision.toString());
      expect(cur.updatedBy).toBe(owner.id);
    });
  });

  describe('fail closed', () => {
    it('a folder cycle denies non-owners and still lets the owner through', async () => {
      await prisma.collection.update({ where: { id: H }, data: { parentId: G } });
      await prisma.collection.update({ where: { id: G }, data: { parentId: H } });
      expect(refusedIds(await push(bob, [req(randomUUID(), H)]))).toHaveLength(1);
      expect((await push(owner, [req(randomUUID(), H)])).refused).toEqual([]);
    });

    it('a chain deeper than 64 denies', async () => {
      let parent: string | null = F;
      const ids: string[] = [];
      for (let i = 0; i < 70; i++) {
        const id = randomUUID();
        ids.push(id);
        await prisma.collection.create({ data: { id, workspaceId: wsId, parentId: parent, name: `d${i}`, revision: 1n } });
        parent = id;
      }
      expect(refusedIds(await push(ann, [req(randomUUID(), ids[69]!)]))).toHaveLength(1);
      expect((await push(ann, [req(randomUUID(), ids[10]!)])).refused).toEqual([]);
    });

    it('enforcement continues after a downgrade; the owner can still clear rules', async () => {
      await prisma.subscription.updateMany({ where: { teamId }, data: { plan: PlanTier.FREE, billingSubscriptionId: null, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - 1000), currentPeriodEnd: new Date(Date.now() - 86_400_000 * 30) } });
      expect(refusedIds(await push(bob, [req(RF, F, { name: 'x' })]))).toEqual([RF]);
      expect(await errOf(setRule(H, [ann.id]))).toMatchObject({ status: 402 });
      // lapsed past grace: the account is read-only (403) for everyone, rules stay in force
      const r = await errOf(setRule(F, null));
      expect([null, 'PLAN_READ_ONLY']).toContain(r === null ? null : r.code);
    });
  });

  describe('PUT /sync/folder-access', () => {
    it('is OWNER only', async () => {
      expect(await errOf(ctl.folderAccess(ann, { workspaceId: wsId, collectionId: F, editors: [] } as never))).toMatchObject({ status: 403 });
      expect(await errOf(ctl.folderAccess(vic, { workspaceId: wsId, collectionId: F, editors: [] } as never))).toMatchObject({ status: 403 });
      const outsider = await mkUser('Out');
      expect(await errOf(ctl.folderAccess(outsider, { workspaceId: wsId, collectionId: F, editors: [] } as never))).toMatchObject({ code: 'WORKSPACE_NOT_FOUND', status: 404 });
    });

    it('needs the plan to set a rule; clearing works on any plan', async () => {
      await prisma.subscription.updateMany({ where: { teamId }, data: { plan: PlanTier.PRO } });
      expect(await errOf(setRule(H, [ann.id]))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
      expect(await setRule(F, null)).toMatchObject({ editors: null });
      expect(await editorsOf(F)).toBeNull();
    });

    it('stores a revision, a change-log entry, an SSE change and an audit entry; filters non-members', async () => {
      const stranger = await mkUser('Stranger');
      const seen: string[] = [];
      const sub = streams.subscribe(wsId, owner.id).subscribe((e) => { if (e.type === 'change') seen.push(e.newRevision); });
      const before = BigInt(await cur());
      const out = await setRule(H, [bob.id, bob.id, stranger.id, randomUUID()]);
      sub.unsubscribe();
      expect(out.editors).toEqual([bob.id]);
      expect(BigInt(out.newRevision)).toBe(before + 1n);
      expect(seen).toEqual([out.newRevision]);
      expect(await editorsOf(H)).toEqual([bob.id]);
      const row = await prisma.collection.findUniqueOrThrow({ where: { id: H } });
      expect(row.revision).toBe(before + 1n);
      expect(row.updatedBy).toBe(owner.id);
      const log = await prisma.changeLog.findMany({ where: { rowId: H, revision: before + 1n } });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ table: 'collection', op: 'update', fields: ['editors'] });
      expect(log[0]!.before).toEqual({ editors: null });
      expect(await prisma.auditLogEntry.count({ where: { teamId, action: 'FOLDER_ACCESS_CHANGED' } })).toBeGreaterThanOrEqual(3);
    });

    it('an unchanged rule does not move the revision; [] means owners only', async () => {
      const first = await setRule(H, []);
      expect(await editorsOf(H)).toEqual([]);
      const again = await setRule(H, []);
      expect(again.newRevision).toBe(first.newRevision);
      expect(refusedIds(await push(ann, [req(RH, H, { name: 'x' })]))).toEqual([RH]);
      expect((await push(owner, [req(RH, H, { name: 'x' })])).refused).toEqual([]);
    });

    it('rejects unknown, deleted and foreign rows; personal workspaces; more than 100 editors', async () => {
      expect(await errOf(setRule(randomUUID(), []))).toMatchObject({ code: 'ROW_NOT_FOUND', status: 404 });
      await push(owner, [del('collection', H)]);
      expect(await errOf(setRule(H, []))).toMatchObject({ code: 'ROW_NOT_FOUND' });
      const w = await prisma.workspace.create({ data: { name: 'mine', ownerUserId: owner.id } });
      expect(await errOf(ctl.folderAccess(owner, { workspaceId: w.id, collectionId: F, editors: [] } as never))).toMatchObject({ status: 404 });
      const { FolderAccessInput } = await import('@volt/shared');
      expect(FolderAccessInput.safeParse({ workspaceId: wsId, collectionId: F, editors: Array.from({ length: 101 }, () => randomUUID()) }).success).toBe(false);
      expect(FolderAccessInput.safeParse({ workspaceId: wsId, collectionId: 'x', editors: null }).success).toBe(false);
    });
  });

  describe('pull wire', () => {
    it('carries `editors` only for folders that have a rule, only to F3+ pulls', async () => {
      const full = await sync.pull(wsId, '0', ['collection', 'request']);
      expect(full.syncVersion).toBe(4);
      const byId = new Map(full.changes.map((c) => [c.rowId, c]));
      expect((byId.get(F) as { data: Record<string, unknown> }).data.editors).toEqual([ann.id]);
      expect((byId.get(L) as { data: Record<string, unknown> }).data.editors).toEqual([ann.id]);
      expect('editors' in (byId.get(H) as { data: Record<string, unknown> }).data).toBe(false);
      expect('editors' in (byId.get(RF) as { data: Record<string, unknown> }).data).toBe(false);
      const legacy = await sync.pull(wsId, '0');
      expect(legacy.changes.every((c) => c.op === 'delete' || !('editors' in c.data))).toBe(true);
    });

    it('a cleared rule is absent from the pulled row (desktop at v4 reads absent as no rule)', async () => {
      const since = await cur();
      await setRule(F, null);
      const p = await sync.pull(wsId, since, ['collection']);
      const row = p.changes.find((c) => c.rowId === F) as { data: Record<string, unknown> };
      expect(row).toBeTruthy();
      expect('editors' in row.data).toBe(false);
    });
  });

  describe('unpublish on collection delete (F6-04)', () => {
    it('deleting the published collection removes its page in the same push', async () => {
      await prisma.publishedDoc.create({ data: { slug: 'x'.repeat(22), workspaceId: wsId, collectionId: H, title: 'H', html: '<p>x</p>', sourceRevision: 1n } });
      await prisma.publishedDoc.create({ data: { slug: 'y'.repeat(22), workspaceId: wsId, collectionId: P, title: 'P', html: '<p>y</p>', sourceRevision: 1n } });
      await push(bob, [del('collection', H)]);
      expect(await prisma.publishedDoc.count({ where: { collectionId: H } })).toBe(0);
      expect(await prisma.publishedDoc.count({ where: { collectionId: P } })).toBe(1);
    });

    it('a refused delete keeps the page', async () => {
      await prisma.publishedDoc.create({ data: { slug: 'z'.repeat(22), workspaceId: wsId, collectionId: F, title: 'F', html: '<p>z</p>', sourceRevision: 1n } });
      await push(bob, [del('collection', F)]);
      expect(await prisma.publishedDoc.count({ where: { collectionId: F } })).toBe(1);
    });
  });
});
