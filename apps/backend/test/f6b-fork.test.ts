// F6-03 fork and merge (docs/decisions/F6.md, F6b) and F6b-00 (docs offline
// notice): copy, permissions, caps, preview, merge in both directions,
// conflicts, deletes, adds, stale, too large, folder-lock abort, concurrency,
// detach. DB-backed: only runs under `pnpm test:db`.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole, OrgRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import type { ForkView, SyncChange, SyncPushInput } from '@volt/shared';
import { FORK_MAX_ROWS } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { forkIdOf } from '../src/sync/fork-ids';
import { DocsService } from '../src/docs/docs.service';
import { DocsPublicController } from '../src/docs/docs.controller';
import { NotificationService } from '../src/notifications/notification.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import { FixedWindowLimiter } from '../src/common/rate-limit';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500, extra: undefined }),
  );

describe.skipIf(!dbTestsEnabled())('F6-03 fork and merge', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);
  // The per-user limiter is not under test here.
  (ctl as unknown as { forks: { limiter: FixedWindowLimiter } }).forks.limiter = new FixedWindowLimiter({ max: 1_000_000, windowMs: 60_000 });

  let owner: RequestUser; // OWNER of both teams and the company
  let ed: RequestUser; // EDITOR of both teams
  let vw: RequestUser; // VIEWER of both teams
  let ed2: RequestUser; // EDITOR of team B only
  let stranger: RequestUser;
  let wsA: string; // source
  let wsB: string; // fork target
  let teamA: string;
  let teamB: string;
  let orgId: string;
  const ROOT = randomUUID();
  const SUB = randomUUID();
  const R1 = randomUUID();
  const R2 = randomUUID();
  const OTHER = randomUUID();
  const R3 = randomUUID();

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });
  const cur = async (ws: string) => (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision;
  const push = async (u: RequestUser, ws: string, changes: SyncChange[]) =>
    ctl.push(u, { workspaceId: ws, baseRevision: (await cur(ws)).toString(), changes, refusals: true } as SyncPushInput);
  const req = (id: string, collectionId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'request', rowId: id,
    data: { id, collectionId, name: 'R', method: 'GET', url: 'https://a.test', ...data },
  });
  const col = (id: string, parentId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'collection', rowId: id, data: { id, parentId, name: 'C', ...data },
  });
  const del = (table: 'request' | 'collection', id: string): SyncChange => ({ op: 'delete', table, rowId: id });
  const fid = (forkId: string, id: string) => forkIdOf(forkId, id);
  const mkFork = (u = owner, over: Record<string, unknown> = {}) =>
    ctl.forkCreate(u, { sourceWorkspaceId: wsA, collectionId: ROOT, targetWorkspaceId: wsB, ...over } as never);
  const preview = (u: RequestUser, id: string, direction: 'toSource' | 'fromSource') => ctl.forkPreview(u, id, { direction });
  const merge = async (u: RequestUser, id: string, direction: 'toSource' | 'fromSource', resolutions: Array<{ rowId: string; group: string; pick: 'fork' | 'source' }> = []) => {
    const p = await preview(u, id, direction);
    return ctl.forkMerge(u, id, { direction, sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions } as never);
  };
  const reqRow = (id: string) => prisma.apiRequest.findUniqueOrThrow({ where: { id } });
  const colRow = (id: string) => prisma.collection.findUniqueOrThrow({ where: { id } });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions CASCADE');
    owner = await mkUser('Owner');
    ed = await mkUser('Ed');
    vw = await mkUser('Vw');
    ed2 = await mkUser('Edtwo');
    stranger = await mkUser('Stranger');
    const org = await prisma.organization.create({ data: { name: 'Acme', ownerId: owner.id } });
    orgId = org.id;
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: OrgRole.OWNER } });
    await prisma.subscription.create({ data: { organizationId: org.id, ...business() } as never });
    const mkTeam = async (name: string, members: Array<[RequestUser, TeamRole]>) =>
      (
        await prisma.team.create({
          data: { name, ownerId: owner.id, organizationId: org.id, members: { create: members.map(([u, role]) => ({ userId: u.id, role })) } },
        })
      ).id;
    teamA = await mkTeam('A', [[owner, TeamRole.OWNER], [ed, TeamRole.EDITOR], [vw, TeamRole.VIEWER]]);
    teamB = await mkTeam('B', [[owner, TeamRole.OWNER], [ed, TeamRole.EDITOR], [vw, TeamRole.VIEWER], [ed2, TeamRole.EDITOR]]);
    wsA = (await prisma.workspace.create({ data: { name: 'Source', ownerTeamId: teamA } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'Target', ownerTeamId: teamB } })).id;
    await push(owner, wsA, [
      col(ROOT, null, { name: 'API', description: 'root docs' }),
      col(SUB, ROOT, { name: 'Sub' }),
      req(R1, ROOT, { name: 'One', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] }),
      req(R2, SUB, { name: 'Two', url: 'https://two.test' }),
      col(OTHER, null, { name: 'Other' }),
      req(R3, OTHER, { name: 'Three' }),
    ]);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('fork copy', () => {
    it('copies the subtree with derived ids, consecutive revisions, create entries and pairs', async () => {
      const before = await cur(wsB);
      const f = await mkFork();
      expect(f).toMatchObject({ sourceWorkspaceId: wsA, forkWorkspaceId: wsB, sourceCollectionId: ROOT, forkCollectionId: fid(f.id, ROOT), name: 'API', detached: false, sourceWorkspaceName: 'Source', forkWorkspaceName: 'Target' });
      const cols = await prisma.collection.findMany({ where: { workspaceId: wsB }, orderBy: { revision: 'asc' } });
      expect(cols.map((c) => c.id)).toEqual([fid(f.id, ROOT), fid(f.id, SUB)]);
      expect(cols.map((c) => c.parentId)).toEqual([null, fid(f.id, ROOT)]);
      expect(cols.map((c) => c.forkId)).toEqual([f.id, null]); // root only
      const reqs = await prisma.apiRequest.findMany({ where: { workspaceId: wsB }, orderBy: { revision: 'asc' } });
      expect(reqs.map((r) => r.id).sort()).toEqual([fid(f.id, R1), fid(f.id, R2)].sort());
      expect(reqs.find((r) => r.id === fid(f.id, R2))!.collectionId).toBe(fid(f.id, SUB));
      expect(await prisma.apiRequest.count({ where: { workspaceId: wsB, id: fid(f.id, R3) } })).toBe(0); // not under the root
      const revs = [...cols, ...reqs].map((r) => r.revision).sort((a, b) => (a < b ? -1 : 1));
      expect(revs).toEqual([before + 1n, before + 2n, before + 3n, before + 4n]);
      expect(await cur(wsB)).toBe(before + 4n);
      const log = await prisma.changeLog.findMany({ where: { workspaceId: wsB } });
      expect(log).toHaveLength(4);
      expect(new Set(log.map((l) => l.op))).toEqual(new Set(['create']));
      expect(await prisma.forkRow.count({ where: { forkId: f.id } })).toBe(4);
      // an identical copy is up to date
      expect(await ctl.forkStatus(owner, f.id)).toMatchObject({ behind: 0, ahead: 0, conflicts: 0 });
      expect(await prisma.auditLogEntry.count({ where: { teamId: teamB, action: 'FORK_CREATED' } })).toBe(1);
    });

    it('the fork root reaches clients through pull with forkId; a push cannot set or clear it', async () => {
      const f = await mkFork();
      const root = fid(f.id, ROOT);
      const pull = await ctl.pull(ed, wsB, '0', 'collection,request');
      const rootChange = pull.changes.find((c) => c.rowId === root) as { data: Record<string, unknown> };
      expect(rootChange.data.forkId).toBe(f.id);
      const sub = pull.changes.find((c) => c.rowId === fid(f.id, SUB)) as { data: Record<string, unknown> };
      expect('forkId' in sub.data).toBe(false);
      await push(owner, wsB, [col(root, null, { name: 'renamed', forkId: randomUUID() }), col(fid(f.id, SUB), fid(f.id, ROOT), { forkId: randomUUID() })]);
      expect((await colRow(root)).forkId).toBe(f.id);
      expect((await colRow(fid(f.id, SUB))).forkId).toBeNull();
    });

    it('never copies a secret value (none exists on the server) and does not copy folder rules', async () => {
      await push(owner, wsA, [col(ROOT, null, { name: 'API', variables: [{ key: 'token', value: 'sekret-123', secret: true }, { key: 'host', value: 'h.test' }] })]);
      await ctl.folderAccess(owner, { workspaceId: wsA, collectionId: SUB, editors: [owner.id] } as never);
      const f = await mkFork();
      const rootCopy = await colRow(fid(f.id, ROOT));
      expect(JSON.stringify(rootCopy.variables)).not.toContain('sekret-123');
      const hits = await prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT (SELECT count(*) FROM collections WHERE variables::text LIKE '%sekret-123%')
             + (SELECT count(*) FROM change_log WHERE before::text LIKE '%sekret-123%') AS n`;
      expect(Number(hits[0]!.n)).toBe(0);
      const ed2sub = await prisma.$queryRaw<Array<{ editors: string[] | null }>>`SELECT editors::text[] AS editors FROM collections WHERE id = ${fid(f.id, SUB)}::uuid`;
      expect(ed2sub[0]!.editors).toBeNull();
    });

    it('permissions: viewer may fork from, not into; strangers see 404; not a Business team workspace of the company is refused', async () => {
      expect((await errOf(mkFork(vw)))).toMatchObject({ code: 'TEAM_VIEWER_READ_ONLY', status: 403 }); // viewer on target
      expect(await errOf(mkFork(stranger))).toMatchObject({ code: 'WORKSPACE_NOT_FOUND', status: 404 });
      // a viewer of the source who edits the target may fork
      await prisma.teamMember.update({ where: { teamId_userId: { teamId: teamB, userId: ed2.id } }, data: { role: TeamRole.EDITOR } });
      await prisma.teamMember.create({ data: { teamId: teamA, userId: ed2.id, role: TeamRole.VIEWER } });
      expect((await mkFork(ed2)).forkWorkspaceId).toBe(wsB);
      // same workspace
      expect(await errOf(mkFork(owner, { targetWorkspaceId: wsA }))).toMatchObject({ code: 'FORK_TARGET_INVALID' });
      // personal workspace as target
      const mine = await prisma.workspace.create({ data: { name: 'mine', ownerUserId: owner.id } });
      expect(await errOf(mkFork(owner, { targetWorkspaceId: mine.id }))).toMatchObject({ code: 'FORK_TARGET_INVALID' });
      // another company
      const org2 = await prisma.organization.create({ data: { name: 'Other', ownerId: owner.id } });
      await prisma.subscription.create({ data: { organizationId: org2.id, ...business() } as never });
      const t2 = await prisma.team.create({ data: { name: 'X', ownerId: owner.id, organizationId: org2.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }] } } });
      const w2 = await prisma.workspace.create({ data: { name: 'x', ownerTeamId: t2.id } });
      expect(await errOf(mkFork(owner, { targetWorkspaceId: w2.id }))).toMatchObject({ code: 'FORK_TARGET_INVALID' });
      // a team without a company
      const t3 = await prisma.team.create({ data: { name: 'Solo', ownerId: owner.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }] } } });
      await prisma.subscription.create({ data: { teamId: t3.id, ...business() } as never });
      const w3 = await prisma.workspace.create({ data: { name: 'solo', ownerTeamId: t3.id } });
      expect(await errOf(mkFork(owner, { targetWorkspaceId: w3.id }))).toMatchObject({ code: 'FORK_TARGET_INVALID' });
    });

    it('needs the Business plan on both sides (403)', async () => {
      await prisma.subscription.update({ where: { organizationId: orgId }, data: { plan: PlanTier.PRO } });
      expect(await errOf(mkFork())).toMatchObject({ code: 'PLAN_FEATURE_UNAVAILABLE', status: 403 });
      expect(await prisma.collectionFork.count()).toBe(0);
    });

    it('caps: over 2,000 rows is 422 FORK_TOO_LARGE; a 21st fork of one workspace is 422 FORK_LIMIT; nothing is written', async () => {
      await prisma.apiRequest.createMany({
        data: Array.from({ length: FORK_MAX_ROWS }, () => ({ id: randomUUID(), workspaceId: wsA, collectionId: ROOT, name: 'bulk', method: 'GET', url: 'https://b.test', revision: 1n })),
      });
      const before = await cur(wsB);
      expect(await errOf(mkFork())).toMatchObject({ code: 'FORK_TOO_LARGE', status: 422 });
      expect(await cur(wsB)).toBe(before);
      expect(await prisma.collection.count({ where: { workspaceId: wsB } })).toBe(0);
      await prisma.apiRequest.deleteMany({ where: { name: 'bulk' } });
      for (let i = 0; i < 20; i++) await mkFork();
      expect(await errOf(mkFork())).toMatchObject({ code: 'FORK_LIMIT', status: 422 });
      // another collection of the same source workspace counts against the same 20
      expect(await errOf(mkFork(owner, { collectionId: OTHER }))).toMatchObject({ code: 'FORK_LIMIT' });
      expect(await prisma.collectionFork.count()).toBe(20);
    }, 60_000);

    it('a deleted fork frees its slot', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) ids.push((await mkFork()).id);
      expect(await errOf(mkFork())).toMatchObject({ code: 'FORK_LIMIT' });
      await push(owner, wsB, [del('collection', fid(ids[0]!, ROOT))]);
      expect((await mkFork()).id).toBeTruthy();
      expect(await errOf(mkFork())).toMatchObject({ code: 'FORK_LIMIT' });
    }, 60_000);

    it('a missing or deleted collection is 404', async () => {
      expect(await errOf(mkFork(owner, { collectionId: randomUUID() }))).toMatchObject({ code: 'ROW_NOT_FOUND', status: 404 });
      await push(owner, wsA, [del('collection', OTHER)]);
      expect(await errOf(mkFork(owner, { collectionId: OTHER }))).toMatchObject({ code: 'ROW_NOT_FOUND' });
    });

    it('a retry with the same forkId is idempotent; another caller or target with that id is refused', async () => {
      const id = randomUUID();
      const a = await mkFork(owner, { forkId: id });
      const rev = await cur(wsB);
      const b = await mkFork(owner, { forkId: id });
      expect(b.id).toBe(a.id);
      expect(await cur(wsB)).toBe(rev);
      expect(await prisma.collection.count({ where: { workspaceId: wsB } })).toBe(2);
      expect(await prisma.collectionFork.count()).toBe(1);
      expect(await errOf(mkFork(ed, { forkId: id }))).toMatchObject({ status: 409 });
    });

    it('two copies at once with the same forkId make one copy', async () => {
      const id = randomUUID();
      const out = await Promise.all([mkFork(owner, { forkId: id }), mkFork(owner, { forkId: id })]);
      expect(out[0]!.id).toBe(out[1]!.id);
      expect(await prisma.collection.count({ where: { workspaceId: wsB } })).toBe(2);
      expect(await prisma.forkRow.count({ where: { forkId: id } })).toBe(4);
    });

    it('list: forks of a workspace as source and as fork side; names hidden without access', async () => {
      const f = await mkFork();
      expect((await ctl.forkList(owner, wsA)).items.map((x) => x.id)).toEqual([f.id]);
      expect((await ctl.forkList(owner, wsB)).items.map((x) => x.id)).toEqual([f.id]);
      // ed2 is only in team B: sees the fork on B, not the source name, and no status
      const seen = (await ctl.forkList(ed2, wsB)).items[0] as ForkView;
      expect(seen.sourceWorkspaceName).toBeNull();
      expect(seen.forkWorkspaceName).toBe('Target');
      expect(await errOf(ctl.forkStatus(ed2, f.id))).toMatchObject({ code: 'FORK_NOT_FOUND', status: 404 });
      expect(await errOf(ctl.forkList(stranger, wsB))).toMatchObject({ status: 404 });
      expect(await errOf(ctl.forkStatus(owner, randomUUID()))).toMatchObject({ code: 'FORK_NOT_FOUND' });
    });
  });

  describe('preview and merge', () => {
    let f: ForkView;
    let FR1: string;
    let FR2: string;
    let FROOT: string;
    let FSUB: string;
    beforeEach(async () => {
      f = await mkFork();
      FR1 = fid(f.id, R1);
      FR2 = fid(f.id, R2);
      FROOT = fid(f.id, ROOT);
      FSUB = fid(f.id, SUB);
    });

    it('status counts behind, ahead and conflicts', async () => {
      await push(owner, wsA, [req(R1, ROOT, { name: 'One', url: 'https://one-new.test' })]); // source only
      await push(owner, wsB, [req(FR2, FSUB, { name: 'Two-fork' })]); // fork only
      expect(await ctl.forkStatus(owner, f.id)).toMatchObject({ behind: 1, ahead: 1, conflicts: 0 });
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://one-fork.test' })]);
      expect(await ctl.forkStatus(owner, f.id)).toMatchObject({ behind: 1, ahead: 2, conflicts: 1 });
    });

    it('one-sided change goes through in each direction; the other side keeps its own', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { name: 'One', url: 'https://fork-edit.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p).toMatchObject({ direction: 'toSource', total: 1, tooLarge: false, conflictCount: 0 });
      expect(p.rows[0]).toMatchObject({ rowId: R1, table: 'request', status: 'changed', groups: ['address'], conflicts: [] });
      expect((await preview(ed, f.id, 'fromSource')).rows).toEqual([]);
      const before = await cur(wsA);
      const out = await merge(ed, f.id, 'toSource');
      expect(out).toMatchObject({ added: 0, changed: 1, deleted: 0 });
      expect((await reqRow(R1)).url).toBe('https://fork-edit.test');
      expect((await reqRow(R1)).name).toBe('One');
      expect((await reqRow(R1)).updatedBy).toBe(ed.id);
      expect(await cur(wsA)).toBe(before + 1n);
      expect(out.sourceRevision).toBe((before + 1n).toString());
      // history: a normal update entry on the source row
      expect(await prisma.changeLog.count({ where: { workspaceId: wsA, rowId: R1, op: 'update' } })).toBeGreaterThan(0);
      // the merged pair is equal again: nothing is left in either direction
      expect((await preview(ed, f.id, 'toSource')).rows).toEqual([]);
      expect((await preview(ed, f.id, 'fromSource')).rows).toEqual([]);
      expect(await prisma.auditLogEntry.count({ where: { teamId: teamA, action: 'FORK_MERGED' } })).toBe(1);

      // and back down
      await push(owner, wsA, [req(R2, SUB, { name: 'Two', url: 'https://two-src.test' })]);
      const down = await merge(ed, f.id, 'fromSource');
      expect(down).toMatchObject({ changed: 1 });
      expect((await reqRow(FR2)).url).toBe('https://two-src.test');
      expect(down.forkRevision).toBe((await cur(wsB)).toString());
    });

    it('different groups on both sides merge cleanly; the same group is a conflict listed per group and needs a pick', async () => {
      await push(owner, wsA, [req(R1, ROOT, { name: 'Src name', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      await push(owner, wsB, [req(FR1, FROOT, { name: 'One', url: 'https://fork.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p.rows[0]).toMatchObject({ status: 'changed', groups: ['address'], conflicts: [] });
      await merge(ed, f.id, 'toSource');
      expect(await reqRow(R1)).toMatchObject({ name: 'Src name', url: 'https://fork.test' });

      // now both change the url
      await push(owner, wsA, [req(R1, ROOT, { name: 'Src name', url: 'https://s2.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      await push(owner, wsB, [req(FR1, FROOT, { name: 'One', url: 'https://f2.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const c = await preview(ed, f.id, 'toSource');
      expect(c).toMatchObject({ conflictCount: 1 });
      expect(c.rows[0]).toMatchObject({ rowId: R1, status: 'conflict', conflicts: ['address'] });
      const d = await ctl.forkDiff(ed, f.id, { rowId: R1 });
      expect(d.groups).toEqual([{ group: 'address', source: { url: 'https://s2.test', queryParams: [], pathVariables: [] }, fork: { url: 'https://f2.test', queryParams: [], pathVariables: [] } }]);
      expect(d.deletedOn).toBeNull();
      // no pick: refused, nothing written
      const rev = await cur(wsA);
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: c.sourceRevision, forkRevision: c.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'MERGE_UNRESOLVED', status: 422 });
      expect(await cur(wsA)).toBe(rev);
      // pick the fork
      await merge(ed, f.id, 'toSource', [{ rowId: R1, group: 'address', pick: 'fork' }]);
      expect((await reqRow(R1)).url).toBe('https://f2.test');
      // the conflict is gone either way; the source's name change is still pending for the fork
      expect((await preview(ed, f.id, 'toSource')).rows).toEqual([]);
      expect((await preview(ed, f.id, 'fromSource')).rows[0]).toMatchObject({ groups: ['name'], conflicts: [] });
    });

    it('picking Source keeps the source value; the fork value then shows up as a fork-only change', async () => {
      await push(owner, wsA, [req(R1, ROOT, { name: 'One', url: 'https://s.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      await push(owner, wsB, [req(FR1, FROOT, { name: 'One', url: 'https://f.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const rev = await cur(wsA);
      const out = await merge(ed, f.id, 'toSource', [{ rowId: R1, group: 'address', pick: 'source' }]);
      expect(out.changed).toBe(0);
      expect((await reqRow(R1)).url).toBe('https://s.test');
      expect(await cur(wsA)).toBe(rev);
      expect((await preview(ed, f.id, 'toSource')).rows).toEqual([]); // rejected once: not asked again
      expect((await preview(ed, f.id, 'fromSource')).rows[0]).toMatchObject({ groups: ['address'], conflicts: [] });
    });

    it('delete versus unchanged deletes; delete versus change is a conflict with either pick', async () => {
      await push(owner, wsB, [del('request', FR2)]);
      expect((await preview(ed, f.id, 'toSource')).rows[0]).toMatchObject({ rowId: R2, status: 'deleted' });
      expect((await preview(ed, f.id, 'fromSource')).rows).toEqual([]);
      expect(await merge(ed, f.id, 'toSource')).toMatchObject({ deleted: 1 });
      expect((await reqRow(R2)).deletedAt).not.toBeNull();
      expect(await prisma.forkRow.count({ where: { forkId: f.id, sourceRowId: R2 } })).toBe(0);

      // R1: deleted on the source, edited on the fork
      await push(owner, wsA, [del('request', R1)]);
      await push(owner, wsB, [req(FR1, FROOT, { name: 'edited on fork', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p.rows[0]).toMatchObject({ rowId: R1, status: 'conflict', conflicts: ['_row'] });
      expect(await ctl.forkDiff(ed, f.id, { rowId: R1 })).toMatchObject({ deletedOn: 'source', groups: [] });
      await merge(ed, f.id, 'toSource', [{ rowId: R1, group: '_row', pick: 'fork' }]); // keep: undelete with the fork's content
      expect(await reqRow(R1)).toMatchObject({ deletedAt: null, name: 'edited on fork' });
      // fork's delete versus source's change, resolved by deleting
      await push(owner, wsB, [del('request', FR1)]);
      await push(owner, wsA, [req(R1, ROOT, { name: 'src edit again' })]);
      await merge(ed, f.id, 'fromSource', [{ rowId: R1, group: '_row', pick: 'fork' }]); // fork deleted wins: nothing restored on the fork
      expect((await reqRow(FR1)).deletedAt).not.toBeNull();
      await merge(ed, f.id, 'toSource', [{ rowId: R1, group: '_row', pick: 'fork' }]); // origin (fork) deleted, source changed: delete it
      expect((await reqRow(R1)).deletedAt).not.toBeNull();
    });

    it('adds: new rows on either side are copied with derived ids and parents mapped', async () => {
      const NF = randomUUID();
      const NR = randomUUID();
      await push(owner, wsB, [col(NF, FROOT, { name: 'New folder' }), req(NR, NF, { name: 'New request', url: 'https://new.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p.rows.map((r) => [r.table, r.status])).toEqual([['collection', 'added'], ['request', 'added']]);
      expect(await merge(ed, f.id, 'toSource')).toMatchObject({ added: 2 });
      const srcFolder = await prisma.collection.findFirstOrThrow({ where: { workspaceId: wsA, name: 'New folder' } });
      expect(srcFolder.parentId).toBe(ROOT);
      const srcReq = await prisma.apiRequest.findFirstOrThrow({ where: { workspaceId: wsA, name: 'New request' } });
      expect(srcReq.collectionId).toBe(srcFolder.id);
      expect(await prisma.forkRow.count({ where: { forkId: f.id } })).toBe(6);
      expect((await preview(ed, f.id, 'toSource')).rows).toEqual([]);
      expect((await preview(ed, f.id, 'fromSource')).rows).toEqual([]);
      // source side adds go down
      const SR = randomUUID();
      await push(owner, wsA, [req(SR, SUB, { name: 'From source' })]);
      expect(await merge(ed, f.id, 'fromSource')).toMatchObject({ added: 1 });
      const copy = await reqRow(fid(f.id, SR));
      expect(copy.collectionId).toBe(FSUB);
      expect(copy.name).toBe('From source');
    });

    it('moving a request between folders is a place change and is merged', async () => {
      await push(owner, wsB, [req(FR2, FROOT, { name: 'Two', url: 'https://two.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p.rows[0]).toMatchObject({ rowId: R2, groups: ['place'] });
      await merge(ed, f.id, 'toSource');
      expect((await reqRow(R2)).collectionId).toBe(ROOT);
    });

    it('folder fields merge by group too', async () => {
      await push(owner, wsB, [col(FROOT, null, { name: 'API', description: 'fork docs' })]);
      await push(owner, wsA, [col(ROOT, null, { name: 'API v2', description: 'root docs' })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p.rows[0]).toMatchObject({ rowId: ROOT, table: 'collection', groups: ['description'] });
      await merge(ed, f.id, 'toSource');
      expect(await colRow(ROOT)).toMatchObject({ name: 'API v2', description: 'fork docs' });
    });

    it('stale: a push to either workspace after the preview answers 409 MERGE_STALE and writes nothing', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://x.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      await push(owner, wsB, [req(fid(f.id, R3), null, { name: 'unrelated' })]);
      const rev = await cur(wsA);
      const e = await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never));
      expect(e).toMatchObject({ code: 'MERGE_STALE', status: 409 });
      expect(await cur(wsA)).toBe(rev);
      const p2 = await preview(ed, f.id, 'toSource');
      await push(owner, wsA, [req(R3, OTHER, { name: 'src side moved' })]);
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p2.sourceRevision, forkRevision: p2.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'MERGE_STALE' });
    });

    it('too large: more than 500 changed rows is 422 MERGE_TOO_LARGE and the preview says so', async () => {
      await prisma.apiRequest.createMany({
        data: Array.from({ length: 501 }, () => ({ id: randomUUID(), workspaceId: wsB, collectionId: FSUB, name: 'many', method: 'GET', url: 'https://m.test', revision: 1n })),
      });
      const p = await preview(ed, f.id, 'toSource');
      expect(p).toMatchObject({ total: 501, tooLarge: true });
      expect(p.rows).toHaveLength(500);
      const rev = await cur(wsA);
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'MERGE_TOO_LARGE', status: 422 });
      expect(await cur(wsA)).toBe(rev);
    });

    it('permissions: toSource needs EDITOR on the source, fromSource EDITOR on the fork; viewers can preview', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://x.test' })]);
      expect((await preview(vw, f.id, 'toSource')).total).toBe(1);
      const p = await preview(vw, f.id, 'toSource');
      expect(await errOf(ctl.forkMerge(vw, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'TEAM_VIEWER_READ_ONLY', status: 403 });
      // a member of the source team only (viewer on B)
      const sa = await mkUser('Sa');
      await prisma.teamMember.create({ data: { teamId: teamA, userId: sa.id, role: TeamRole.EDITOR } });
      expect(await errOf(preview(sa, f.id, 'toSource'))).toMatchObject({ code: 'FORK_NOT_FOUND' });
      expect(await errOf(preview(stranger, f.id, 'toSource'))).toMatchObject({ code: 'FORK_NOT_FOUND' });
    });

    it('a folder lock on the target aborts the whole merge with the list; the owner and listed editors pass; both directions', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://locked.test' }), req(FR2, FSUB, { name: 'Two', url: 'https://two2.test' })]);
      await ctl.folderAccess(owner, { workspaceId: wsA, collectionId: SUB, editors: [owner.id] } as never);
      const rev = await cur(wsA);
      const baseBefore = await prisma.forkRow.findMany({ where: { forkId: f.id }, orderBy: { sourceRowId: 'asc' } });
      const e = await errOf(merge(ed, f.id, 'toSource'));
      expect(e).toMatchObject({ code: 'FOLDER_READ_ONLY', status: 403 });
      expect((e!.extra as { details: { refused: Array<{ rowId: string }> } }).details.refused.map((r) => r.rowId)).toEqual([R2]);
      // all-or-nothing: R1 (unlocked) was not written either, bases untouched
      expect(await cur(wsA)).toBe(rev);
      expect((await reqRow(R1)).url).toBe('https://one.test');
      expect(await prisma.forkRow.findMany({ where: { forkId: f.id }, orderBy: { sourceRowId: 'asc' } })).toEqual(baseBefore);
      expect(await prisma.auditLogEntry.count({ where: { action: 'FORK_MERGED' } })).toBe(0);
      // the owner passes the lock
      expect(await merge(owner, f.id, 'toSource')).toMatchObject({ changed: 2 });
      expect((await reqRow(R2)).url).toBe('https://two2.test');
      // other direction: lock the fork side, change the source, an unlisted editor is refused
      await ctl.folderAccess(owner, { workspaceId: wsB, collectionId: FSUB, editors: [owner.id] } as never);
      await push(owner, wsA, [req(R2, SUB, { name: 'Two', url: 'https://down.test' })]);
      expect(await errOf(merge(ed, f.id, 'fromSource'))).toMatchObject({ code: 'FOLDER_READ_ONLY' });
      expect((await reqRow(FR2)).url).toBe('https://two2.test');
      expect(await merge(owner, f.id, 'fromSource')).toMatchObject({ changed: 1 });
      expect((await reqRow(FR2)).url).toBe('https://down.test');
    });

    it('a read-only (lapsed) target refuses the merge', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://x.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      await prisma.subscription.delete({ where: { organizationId: orgId } }); // legacy Free: no forks
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'PLAN_FEATURE_UNAVAILABLE' });
    });

    it('two merges at once: one applies, the other is stale (or sees nothing left)', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://race.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      const body = { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never;
      const results = await Promise.all([errOf(ctl.forkMerge(ed, f.id, body)), errOf(ctl.forkMerge(owner, f.id, body))]);
      expect(results.filter((r) => r === null)).toHaveLength(1);
      expect(results.find((r) => r !== null)).toMatchObject({ code: 'MERGE_STALE', status: 409 });
      expect(await prisma.changeLog.count({ where: { workspaceId: wsA, rowId: R1, op: 'update' } })).toBeGreaterThan(0);
      expect((await reqRow(R1)).url).toBe('https://race.test');
      // and a merge racing a plain push to the target serializes (no deadlock)
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://race2.test' })]);
      const p2 = await preview(ed, f.id, 'toSource');
      const [m, pu] = await Promise.all([
        errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p2.sourceRevision, forkRevision: p2.forkRevision, resolutions: [] } as never)),
        errOf(push(owner, wsA, [req(R3, OTHER, { name: 'race push' })])),
      ]);
      expect([m, pu].filter((x) => x === null).length).toBeGreaterThanOrEqual(1);
    });

    it('scope: preview, diff and merge can be limited to a subfolder; other rows and their bases stay untouched', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://root-edit.test', headers: [{ key: 'X', value: '1', enabled: true }] }), req(FR2, FSUB, { name: 'Two', url: 'https://sub-edit.test' })]);
      const whole = await preview(ed, f.id, 'toSource');
      expect(whole.rows.map((r) => r.rowId).sort()).toEqual([R1, R2].sort());
      // by source id, by fork id, and by a preview row id
      for (const scope of [SUB, FSUB]) {
        const p = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: scope });
        expect(p.rows.map((r) => r.rowId)).toEqual([R2]);
      }
      expect((await ctl.forkDiff(ed, f.id, { rowId: R2, scopeCollectionId: SUB } as never)).rowId).toBe(R2);
      expect(await errOf(ctl.forkDiff(ed, f.id, { rowId: R1, scopeCollectionId: SUB } as never))).toMatchObject({ code: 'ROW_NOT_FOUND' });
      expect(await errOf(ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: randomUUID() }))).toMatchObject({ code: 'ROW_NOT_FOUND' });
      expect(await errOf(ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: R1 }))).toMatchObject({ code: 'ROW_NOT_FOUND' }); // a request is not a folder
      const p = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: SUB });
      const out = await ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [], scopeCollectionId: SUB } as never);
      expect(out).toMatchObject({ changed: 1 });
      expect((await reqRow(R2)).url).toBe('https://sub-edit.test');
      expect((await reqRow(R1)).url).toBe('https://one.test'); // outside the scope: not merged
      // still pending, and its base was not refreshed
      expect((await preview(ed, f.id, 'toSource')).rows.map((r) => r.rowId)).toEqual([R1]);
      expect((await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: SUB })).rows).toEqual([]);
    });

    it('too large: the error and the preview list the top-level subfolders with their counts; a scoped merge then goes through', async () => {
      const NF = randomUUID();
      await prisma.collection.create({ data: { id: NF, workspaceId: wsB, parentId: FROOT, name: 'Fork folder', revision: 1n } });
      const bulk = (parent: string, n: number) =>
        prisma.apiRequest.createMany({ data: Array.from({ length: n }, () => ({ id: randomUUID(), workspaceId: wsB, collectionId: parent, name: 'many', method: 'GET', url: 'https://m.test', revision: 1n })) });
      await bulk(FSUB, 300);
      await bulk(NF, 300);
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://root-edit.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const p = await preview(ed, f.id, 'toSource');
      expect(p).toMatchObject({ tooLarge: true, total: 602 });
      expect(p.subfolders).toEqual([
        { rowId: expect.any(String), name: 'Fork folder', count: 301 },
        { rowId: SUB, name: 'Sub', count: 300 },
        { rowId: ROOT, name: 'API', count: 1 },
      ]);
      const e = await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never));
      expect(e).toMatchObject({ code: 'MERGE_TOO_LARGE', status: 422 });
      expect((e!.extra as { details: { subfolders: unknown } }).details.subfolders).toEqual(p.subfolders);
      // the offered subfolder ids work as scope
      const sub = p.subfolders![0]!;
      const sp = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: sub.rowId });
      expect(sp).toMatchObject({ tooLarge: false, total: 301 });
      const out = await ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: sp.sourceRevision, forkRevision: sp.forkRevision, resolutions: [], scopeCollectionId: sub.rowId } as never);
      expect(out.added).toBe(301);
      const rest = await preview(ed, f.id, 'toSource');
      expect(rest.total).toBe(301); // SUB's 300 and the root edit
      const sp2 = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: SUB });
      expect(sp2.total).toBe(300);
      await ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: sp2.sourceRevision, forkRevision: sp2.forkRevision, resolutions: [], scopeCollectionId: SUB } as never);
      expect((await preview(ed, f.id, 'toSource')).total).toBe(1);
    }, 60_000);

    it('a deleted fork root is refused in both directions (409 FORK_ROOT_DELETED) and the source is not touched', async () => {
      await push(owner, wsB, [del('collection', FROOT)]);
      const rev = await cur(wsA);
      expect(await errOf(preview(owner, f.id, 'toSource'))).toMatchObject({ code: 'FORK_ROOT_DELETED', status: 409 });
      expect(await errOf(preview(owner, f.id, 'fromSource'))).toMatchObject({ code: 'FORK_ROOT_DELETED' });
      expect(await errOf(ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: '0', forkRevision: '0', resolutions: [] } as never))).toMatchObject({ code: 'FORK_ROOT_DELETED' });
      expect(await errOf(ctl.forkDiff(owner, f.id, { rowId: R1 } as never))).toMatchObject({ code: 'FORK_ROOT_DELETED' });
      expect(await cur(wsA)).toBe(rev);
      expect((await colRow(ROOT)).deletedAt).toBeNull();
      expect((await reqRow(R1)).deletedAt).toBeNull();
    });

    it('a delete-versus-change conflict won by the target is settled: it is not asked again', async () => {
      // target's delete stands: source deleted R1, fork edited it, toSource picks the source
      await push(owner, wsA, [del('request', R1)]);
      await push(owner, wsB, [req(FR1, FROOT, { name: 'edited', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      await merge(ed, f.id, 'toSource', [{ rowId: R1, group: '_row', pick: 'source' }]);
      expect((await preview(ed, f.id, 'toSource')).rows).toEqual([]);
      expect((await preview(ed, f.id, 'fromSource')).rows[0]).toMatchObject({ rowId: R1, status: 'deleted' }); // a plain one-sided delete now
      // target keeps a changed row the origin deleted: the pair is dropped, the row is target-only
      await push(owner, wsA, [req(R2, SUB, { name: 'Two', url: 'https://two-changed.test' })]);
      await push(owner, wsB, [del('request', FR2)]);
      await merge(ed, f.id, 'toSource', [{ rowId: R2, group: '_row', pick: 'source' }]);
      expect(await prisma.forkRow.count({ where: { forkId: f.id, sourceRowId: R2 } })).toBe(0);
      expect((await reqRow(R2)).deletedAt).toBeNull();
      expect((await preview(ed, f.id, 'toSource')).rows.filter((r) => r.rowId === R2)).toEqual([]);
      expect((await preview(ed, f.id, 'fromSource')).rows.find((r) => r.status === 'added' && r.name === 'Two')).toBeTruthy();
    });

    it('a place change skipped because its parent is not in the scope stays pending', async () => {
      const NF = randomUUID();
      await push(owner, wsB, [col(NF, FROOT, { name: 'Fork folder' }), req(FR2, NF, { name: 'Two', url: 'https://two.test' })]);
      const sp = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: SUB });
      expect(sp.rows.map((r) => [r.rowId, r.groups])).toEqual([[R2, ['place']]]);
      await ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: sp.sourceRevision, forkRevision: sp.forkRevision, resolutions: [], scopeCollectionId: SUB } as never);
      expect((await reqRow(R2)).collectionId).toBe(SUB); // not moved: its new folder is not on the source yet
      const rest = await preview(ed, f.id, 'toSource');
      expect(rest.rows.find((r) => r.rowId === R2)).toMatchObject({ groups: ['place'] });
      await merge(ed, f.id, 'toSource');
      expect((await reqRow(R2)).collectionId).not.toBe(SUB);
    });

    it('status and diff are throttled (bounded per-user limiter)', async () => {
      const forks = (ctl as unknown as { forks: { readLimiter: FixedWindowLimiter } }).forks;
      const saved = forks.readLimiter;
      forks.readLimiter = new FixedWindowLimiter({ max: 2, windowMs: 60_000 });
      try {
        await ctl.forkStatus(owner, f.id);
        await errOf(ctl.forkDiff(owner, f.id, { rowId: R1 } as never));
        expect(await errOf(ctl.forkStatus(owner, f.id))).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
        expect(await errOf(ctl.forkDiff(owner, f.id, { rowId: R1 } as never))).toMatchObject({ code: 'RATE_LIMITED' });
      } finally {
        forks.readLimiter = saved;
      }
    });

    it('diff of a place conflict loads just the pair and maps the fork parent', async () => {
      const OTHER2 = randomUUID();
      await push(owner, wsA, [col(OTHER2, ROOT, { name: 'S2' }), req(R1, OTHER2, { name: 'One', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      await push(owner, wsB, [req(FR1, FSUB, { name: 'One', url: 'https://one.test', headers: [{ key: 'X', value: '1', enabled: true }] })]);
      const d = await ctl.forkDiff(ed, f.id, { rowId: R1 } as never);
      expect(d.groups).toEqual([{ group: 'place', source: { collectionId: OTHER2, sortOrder: 0 }, fork: { collectionId: FSUB, sortOrder: 0 } }]);
    });

    it('the company is rechecked on merge', async () => {
      await push(owner, wsB, [req(FR1, FROOT, { url: 'https://x.test' })]);
      const p = await preview(ed, f.id, 'toSource');
      await prisma.team.update({ where: { id: teamB }, data: { organizationId: null } });
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never))).toMatchObject({ code: 'FORK_TARGET_INVALID' });
    });

    it('detached: deleting the source workspace keeps the fork; merge and preview answer 409 FORK_DETACHED', async () => {
      await prisma.workspace.delete({ where: { id: wsA } });
      const view = (await ctl.forkList(owner, wsB)).items[0]!;
      expect(view).toMatchObject({ id: f.id, sourceWorkspaceId: null, detached: true, sourceWorkspaceName: null });
      expect(await ctl.forkStatus(owner, f.id)).toMatchObject({ detached: true, behind: 0, ahead: 0 });
      expect(await errOf(preview(owner, f.id, 'fromSource'))).toMatchObject({ code: 'FORK_DETACHED', status: 409 });
      expect(await errOf(ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: '0', forkRevision: '0', resolutions: [] } as never))).toMatchObject({ code: 'FORK_DETACHED' });
      expect(await prisma.collection.count({ where: { workspaceId: wsB } })).toBe(2); // the fork's rows stay
    });

    it('a soft-deleted source root detaches too', async () => {
      await push(owner, wsA, [del('collection', ROOT)]);
      expect((await ctl.forkList(owner, wsB)).items[0]).toMatchObject({ detached: true });
      expect(await errOf(preview(owner, f.id, 'fromSource'))).toMatchObject({ code: 'FORK_DETACHED' });
    });
  });
});

// F6b-00: a downgrade takes published pages offline: the owner is told once.
describe.skipIf(!dbTestsEnabled())('F6b-00 docs offline notice', () => {
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const docs = new DocsService(workspaces);
  const notes = new NotificationService();
  let owner: RequestUser;
  let ws: string;
  let orgId: string;
  let colId: string;

  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });
  const unread = () => prisma.notification.findMany({ where: { userId: owner.id } });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions CASCADE');
    const u = await prisma.user.create({ data: { email: 'o@volt.test', passwordHash: 'x', name: 'O' } });
    owner = { id: u.id, email: u.email, name: u.name };
    const org = await prisma.organization.create({ data: { name: 'Acme', ownerId: owner.id } });
    orgId = org.id;
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: OrgRole.OWNER } });
    await prisma.subscription.create({ data: { organizationId: org.id, ...business() } as never });
    const team = await prisma.team.create({ data: { name: 'T', ownerId: owner.id, organizationId: org.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }] } } });
    ws = (await prisma.workspace.create({ data: { name: 'Docs ws', ownerTeamId: team.id } })).id;
    colId = randomUUID();
    await prisma.collection.create({ data: { id: colId, workspaceId: ws, name: 'Pub', revision: 1n } });
    await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId: ws, collectionId: colId, name: 'R', method: 'GET', url: 'https://a.test', revision: 1n } });
    await docs.publish(owner.id, { workspaceId: ws, collectionId: colId, options: { bodies: false } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('online page: no reason, no notification', async () => {
    const l = await docs.list(owner.id, ws);
    expect(l.items[0]!.offlineReason).toBeUndefined();
    expect(await unread()).toHaveLength(0);
  });

  it('after a downgrade the list says offlineReason plan and the owner gets exactly one notification, however often it is read', async () => {
    await prisma.subscription.delete({ where: { organizationId: orgId } });
    const l = await docs.list(owner.id, ws);
    expect(l.items[0]).toMatchObject({ collectionId: colId, offlineReason: 'plan' });
    await docs.list(owner.id, ws);
    await Promise.all([docs.list(owner.id, ws), docs.list(owner.id, ws)]);
    const rows = await unread();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'docs_offline', commentId: null, subjectId: colId, workspaceId: ws, subjectTitle: 'Pub' });
    const page = await notes.list({ id: owner.id, email: owner.email });
    expect(page.items[0]).toMatchObject({ kind: 'docs_offline', commentId: null, table: 'collection', rowId: colId, excerpt: 'Pub', actor: null, workspace: { id: ws, name: 'Docs ws' } });
    expect((await notes.unreadCount(owner.id)).count).toBe(1);
  });

  it('a publisher who has left the workspace is not notified', async () => {
    const u2 = await prisma.user.create({ data: { email: 'p2@volt.test', passwordHash: 'x', name: 'P2' } });
    const team = await prisma.team.findFirstOrThrow({});
    await prisma.teamMember.create({ data: { teamId: team.id, userId: u2.id, role: TeamRole.OWNER } });
    await docs.publish(u2.id, { workspaceId: ws, collectionId: colId, options: { bodies: false } });
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: u2.id } } });
    await prisma.subscription.delete({ where: { organizationId: orgId } });
    await docs.list(owner.id, ws);
    expect(await prisma.notification.count({ where: { userId: u2.id } })).toBe(0);
    expect(await unread()).toHaveLength(0);
  });

  it('the public page read path notices too (once), and a republish after an upgrade clears the mark', async () => {
    const slug = (await prisma.publishedDoc.findFirstOrThrow({ where: { collectionId: colId } })).slug;
    await prisma.subscription.delete({ where: { organizationId: orgId } });
    const pub = new DocsPublicController();
    const res = () => {
      const r = { code: 0, headers: {} as Record<string, string> } as Record<string, unknown> & { code: number };
      const o = {
        setHeader: () => o, status: (c: number) => { r.code = c; return o; }, type: () => o, send: () => o, end: () => o,
      };
      return { r, o };
    };
    const a = res();
    await pub.page(slug, { headers: {}, ip: '1.2.3.4', socket: { remoteAddress: '1.2.3.4' } } as never, a.o as never);
    expect(a.r.code).toBe(404);
    expect(await unread()).toHaveLength(1);
    pub.planOk.delete(slug);
    await pub.page(slug, { headers: {}, ip: '1.2.3.4', socket: { remoteAddress: '1.2.3.4' } } as never, res().o as never);
    expect(await unread()).toHaveLength(1);
    // upgrade and republish: online again, mark cleared
    await prisma.subscription.create({ data: { organizationId: orgId, ...business() } as never });
    const v = await docs.publish(owner.id, { workspaceId: ws, collectionId: colId, options: { bodies: false } });
    expect(v.offlineReason).toBeUndefined();
    expect((await prisma.publishedDoc.findFirstOrThrow({ where: { collectionId: colId } })).offlineNotifiedAt).toBeNull();
    // a second downgrade tells again
    await prisma.subscription.delete({ where: { organizationId: orgId } });
    await docs.list(owner.id, ws);
    expect(await unread()).toHaveLength(2);
  });
});
