// F6b functional QA, adversarial extras on top of f6b-fork.test.ts. DB-backed.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole, OrgRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import type { SyncChange, SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { forkIdOf } from '../src/sync/fork-ids';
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
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F6b QA adversarial', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);
  const free = () => ((ctl as unknown as { forks: { limiter: FixedWindowLimiter } }).forks.limiter = new FixedWindowLimiter({ max: 1_000_000, windowMs: 60_000 }));
  free();

  let owner: RequestUser, ed: RequestUser, vw: RequestUser;
  let wsA: string, wsB: string, teamB: string, orgId: string;
  const ROOT = randomUUID(), SUB = randomUUID(), R1 = randomUUID(), R2 = randomUUID(), OUT = randomUUID();

  const mkUser = async (n: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${n}@volt.test`, passwordHash: 'x', name: n } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });
  const cur = async (ws: string) => (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision;
  const push = async (u: RequestUser, ws: string, changes: SyncChange[]) =>
    ctl.push(u, { workspaceId: ws, baseRevision: (await cur(ws)).toString(), changes, refusals: true } as SyncPushInput);
  const req = (id: string, collectionId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'request', rowId: id, data: { id, collectionId, name: 'R', method: 'GET', url: 'https://a.test', ...data },
  });
  const col = (id: string, parentId: string | null, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert', table: 'collection', rowId: id, data: { id, parentId, name: 'C', ...data },
  });
  const fid = forkIdOf;
  const mkFork = (u = owner, over: Record<string, unknown> = {}) =>
    ctl.forkCreate(u, { sourceWorkspaceId: wsA, collectionId: ROOT, targetWorkspaceId: wsB, ...over } as never);
  const rawMerge = (u: RequestUser, id: string, direction: 'toSource' | 'fromSource', p: { sourceRevision: string; forkRevision: string }, resolutions: unknown[] = []) =>
    ctl.forkMerge(u, id, { direction, sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions } as never);
  const merge = async (u: RequestUser, id: string, d: 'toSource' | 'fromSource', resolutions: unknown[] = []) =>
    rawMerge(u, id, d, await ctl.forkPreview(u, id, { direction: d }), resolutions);

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions CASCADE');
    owner = await mkUser('owner'); ed = await mkUser('ed'); vw = await mkUser('vw');
    const org = await prisma.organization.create({ data: { name: 'Acme', ownerId: owner.id } });
    orgId = org.id;
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: OrgRole.OWNER } });
    await prisma.subscription.create({ data: { organizationId: org.id, ...business() } as never });
    const mk = async (name: string) =>
      (await prisma.team.create({ data: { name, ownerId: owner.id, organizationId: org.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }, { userId: ed.id, role: TeamRole.EDITOR }, { userId: vw.id, role: TeamRole.VIEWER }] } } })).id;
    const teamA = await mk('A');
    teamB = await mk('B');
    wsA = (await prisma.workspace.create({ data: { name: 'Source', ownerTeamId: teamA } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'Target', ownerTeamId: teamB } })).id;
    await push(owner, wsA, [col(ROOT, null, { name: 'API' }), col(SUB, ROOT, { name: 'Sub' }), req(R1, ROOT, { name: 'One' }), req(R2, SUB, { name: 'Two' }), col(OUT, null, { name: 'Outside' })]);
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it('a secret value pushed on the fork side never reaches the source through merge', async () => {
    const f = await mkFork();
    await push(owner, wsB, [col(fid(f.id, ROOT), null, { name: 'API', variables: [{ key: 'tok', value: 'sekret-xyz', secret: true }, { key: 'h', value: 'ok' }] })]);
    await merge(owner, f.id, 'toSource');
    const hits = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT (SELECT count(*) FROM collections WHERE variables::text LIKE '%sekret-xyz%')
           + (SELECT count(*) FROM change_log WHERE before::text LIKE '%sekret-xyz%') AS n`;
    expect(Number(hits[0]!.n)).toBe(0);
  });

  it('resolutions naming foreign or unknown rows or bogus groups write nothing extra', async () => {
    const f = await mkFork();
    await push(owner, wsB, [req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://fork.test' })]);
    const before = await prisma.apiRequest.findUniqueOrThrow({ where: { id: R2 } });
    const out = await merge(owner, f.id, 'toSource', [
      { rowId: R2, group: 'address', pick: 'fork' },
      { rowId: randomUUID(), group: 'name', pick: 'fork' },
      { rowId: R1, group: 'nonsense', pick: 'fork' },
    ]).catch((e) => e);
    // either accepted (ignored) or rejected, never a 500 and never a write to R2
    if (out instanceof Error) expect((out as AppError).status).toBeLessThan(500);
    const after = await prisma.apiRequest.findUniqueOrThrow({ where: { id: R2 } });
    expect(after.revision).toBe(before.revision);
  });

  it('garbage or missing revisions are a client error, never 500; wrong direction value is rejected', async () => {
    const f = await mkFork();
    const e1 = await errOf(rawMerge(owner, f.id, 'toSource', { sourceRevision: 'abc', forkRevision: '1' }));
    expect(e1 && e1.status).toBeLessThan(500);
    const e2 = await errOf(ctl.forkMerge(owner, f.id, { direction: 'sideways', sourceRevision: '1', forkRevision: '1', resolutions: [] } as never));
    expect(e2 && e2.status).toBeLessThan(500);
  });

  it('a request moved out of the fork subtree is not silently lost or duplicated on merge', async () => {
    const f = await mkFork();
    const FOUT = randomUUID();
    await push(owner, wsB, [col(FOUT, null, { name: 'Elsewhere' }), req(fid(f.id, R1), FOUT, { name: 'One' })]);
    const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
    const out = await rawMerge(owner, f.id, 'toSource', p).catch((e) => e);
    if (out instanceof Error) {
      expect((out as AppError).status).toBeLessThan(500);
    }
    // source request must still exist exactly once
    expect(await prisma.apiRequest.count({ where: { workspaceId: wsA, id: R1 } })).toBe(1);
    // and never be moved into a folder of another workspace
    const r = await prisma.apiRequest.findUniqueOrThrow({ where: { id: R1 } });
    if (r.collectionId) expect((await prisma.collection.findUniqueOrThrow({ where: { id: r.collectionId } })).workspaceId).toBe(wsA);
  });

  it('exactly 500 changed rows merge; 501 is MERGE_TOO_LARGE and writes nothing', async () => {
    const f = await mkFork();
    const mk = (n: number) => Array.from({ length: n }, (_, i) => req(randomUUID(), fid(f.id, ROOT), { name: `n${i}` }));
    await push(owner, wsB, mk(501));
    const rev = await cur(wsA);
    const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
    expect(p.tooLarge).toBe(true);
    expect(await errOf(rawMerge(owner, f.id, 'toSource', p))).toMatchObject({ code: 'MERGE_TOO_LARGE', status: 422 });
    expect(await cur(wsA)).toBe(rev);
    // remove one -> exactly 500
    const one = await prisma.apiRequest.findFirstOrThrow({ where: { workspaceId: wsB, name: 'n0' } });
    await push(owner, wsB, [{ op: 'delete', table: 'request', rowId: one.id }]);
    const p2 = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
    expect(p2.total).toBe(500);
    expect(await rawMerge(owner, f.id, 'toSource', p2)).toMatchObject({ added: 500 });
  }, 60_000);

  it('downgrade after fork: merge is refused (403) and nothing is written', async () => {
    const f = await mkFork();
    await push(owner, wsB, [req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://x.test' })]);
    const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
    await prisma.subscription.update({ where: { organizationId: orgId }, data: { plan: PlanTier.PRO } });
    const rev = await cur(wsA);
    expect(await errOf(rawMerge(owner, f.id, 'toSource', p))).toMatchObject({ code: 'PLAN_FEATURE_UNAVAILABLE', status: 403 });
    expect(await cur(wsA)).toBe(rev);
  });

  it('a member removed from the fork workspace cannot preview, diff or merge (404)', async () => {
    const f = await mkFork();
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: teamB, userId: ed.id } } });
    expect(await errOf(ctl.forkPreview(ed, f.id, { direction: 'toSource' }))).toMatchObject({ status: 404 });
    expect(await errOf(ctl.forkStatus(ed, f.id))).toMatchObject({ status: 404 });
    expect(await errOf(rawMerge(ed, f.id, 'toSource', { sourceRevision: '0', forkRevision: '0' }))).toMatchObject({ status: 404 });
  });

  it('viewer cannot merge in either direction, even with fresh revisions', async () => {
    const f = await mkFork();
    const p = await ctl.forkPreview(vw, f.id, { direction: 'toSource' });
    expect((await errOf(rawMerge(vw, f.id, 'toSource', p)))?.status).toBe(403);
    expect((await errOf(rawMerge(vw, f.id, 'fromSource', p)))?.status).toBe(403);
  });

  it('merge writes change_log entries with the merger as actor, including a delete', async () => {
    const f = await mkFork();
    await push(owner, wsB, [{ op: 'delete', table: 'request', rowId: fid(f.id, R2) }, req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://c.test' })]);
    await merge(ed, f.id, 'toSource');
    const log = await prisma.changeLog.findMany({ where: { workspaceId: wsA, rowId: { in: [R1, R2] } }, orderBy: { revision: 'asc' } });
    const del = log.find((l) => l.rowId === R2 && l.op === 'delete');
    const upd = log.filter((l) => l.rowId === R1 && l.op === 'update').at(-1);
    expect(del).toBeTruthy();
    expect(upd).toBeTruthy();
    expect(del!.actorId).toBe(ed.id);
  });

  it('a retried create with the same forkId after edits adds nothing and keeps the fork edits', async () => {
    const id = randomUUID();
    const f = await mkFork(owner, { forkId: id });
    await push(owner, wsB, [req(fid(id, R1), fid(id, ROOT), { name: 'edited' })]);
    const rev = await cur(wsB);
    const again = await mkFork(owner, { forkId: id });
    expect(again.id).toBe(f.id);
    expect(await cur(wsB)).toBe(rev);
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: fid(id, R1) } })).name).toBe('edited');
    // ed (not creator) cannot take over the id
    expect(await errOf(mkFork(ed, { forkId: id }))).toMatchObject({ status: 409 });
  });

  it('rate limit: the 21st preview within a minute is 429', async () => {
    const f = await mkFork();
    (ctl as unknown as { forks: { limiter: FixedWindowLimiter } }).forks.limiter = new FixedWindowLimiter({ max: 20, windowMs: 60_000, maxKeys: 100 });
    let last: unknown = null;
    for (let i = 0; i < 21; i++) last = await errOf(ctl.forkPreview(owner, f.id, { direction: 'toSource' }));
    free();
    expect(last).toMatchObject({ status: 429 });
  });

  describe('scopeCollectionId', () => {
    it('scopes preview by source id and by fork id; merge writes only in scope and leaves the rest pending', async () => {
      const f = await mkFork();
      await push(owner, wsB, [
        req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://s1.test' }),
        req(fid(f.id, R2), fid(f.id, SUB), { name: 'Two', url: 'https://s2.test' }),
      ]);
      for (const scope of [SUB, fid(f.id, SUB)]) {
        const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: scope } as never);
        expect(p.rows.map((r) => r.rowId)).toEqual([R2]);
      }
      const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: SUB } as never);
      const r1Rev = (await prisma.apiRequest.findUniqueOrThrow({ where: { id: R1 } })).revision;
      const out = await ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [], scopeCollectionId: SUB } as never);
      expect(out).toMatchObject({ changed: 1 });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: R2 } })).url).toBe('https://s2.test');
      const r1 = await prisma.apiRequest.findUniqueOrThrow({ where: { id: R1 } });
      expect(r1.revision).toBe(r1Rev);
      expect(r1.url).not.toBe('https://s1.test');
      // out-of-scope change is still pending afterwards
      const after = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
      expect(after.rows.map((r) => r.rowId)).toEqual([R1]);
    });

    it('a scope that is not a folder of this fork is 404 (outside folder, request id, random id, another fork)', async () => {
      const f = await mkFork();
      const g = await mkFork(owner, { collectionId: OUT });
      for (const scope of [OUT, R1, randomUUID(), fid(g.id, OUT)]) {
        expect(await errOf(ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: scope } as never)), scope).toMatchObject({ status: 404 });
      }
      const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
      expect(await errOf(ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [], scopeCollectionId: OUT } as never))).toMatchObject({ status: 404 });
    });

    it('over 500 changed rows overall: unscoped is 422 with subfolder counts, a scoped subfolder under 500 merges', async () => {
      const f = await mkFork();
      const mk = (parent: string, n: number) => Array.from({ length: n }, (_, i) => req(randomUUID(), parent, { name: `x${i}` }));
      await push(owner, wsB, [...mk(fid(f.id, SUB), 300), ...mk(fid(f.id, ROOT), 300)]);
      const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource' });
      expect(p.tooLarge).toBe(true);
      expect(JSON.stringify(p)).toContain('subfolders');
      const e = await ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [] } as never).catch((x) => x as AppError);
      expect((e as AppError).code).toBe('MERGE_TOO_LARGE');
      expect(JSON.stringify((e as AppError).extra)).toContain('subfolders');
      const ps = await ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: SUB } as never);
      expect(ps.tooLarge).toBe(false);
      expect(ps.total).toBe(300);
      const out = await ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: ps.sourceRevision, forkRevision: ps.forkRevision, resolutions: [], scopeCollectionId: SUB } as never);
      expect(out.added).toBe(300);
      expect(await prisma.apiRequest.count({ where: { workspaceId: wsA, collectionId: SUB, deletedAt: null } })).toBe(301);
    }, 60_000);

    it('conflicts outside the scope do not block a scoped merge; those inside still need a pick', async () => {
      const f = await mkFork();
      await push(owner, wsA, [req(R1, ROOT, { name: 'One', url: 'https://src1.test' }), req(R2, SUB, { name: 'Two', url: 'https://src2.test' })]);
      await push(owner, wsB, [req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://fk1.test' }), req(fid(f.id, R2), fid(f.id, SUB), { name: 'Two', url: 'https://fk2.test' })]);
      const p = await ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: SUB } as never);
      const base = { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, scopeCollectionId: SUB };
      expect(await errOf(ctl.forkMerge(owner, f.id, { ...base, resolutions: [] } as never))).toMatchObject({ code: 'MERGE_UNRESOLVED' });
      // resolving only the in-scope conflict is enough; R1 (out of scope) must stay untouched
      await ctl.forkMerge(owner, f.id, { ...base, resolutions: [{ rowId: R2, group: 'address', pick: 'fork' }] } as never);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: R2 } })).url).toBe('https://fk2.test');
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: R1 } })).url).toBe('https://src1.test');
      // a resolution for the out-of-scope row must not write it
      const p2 = await ctl.forkPreview(owner, f.id, { direction: 'toSource', scopeCollectionId: SUB } as never);
      await ctl.forkMerge(owner, f.id, { direction: 'toSource', sourceRevision: p2.sourceRevision, forkRevision: p2.forkRevision, scopeCollectionId: SUB, resolutions: [{ rowId: R1, group: 'address', pick: 'fork' }] } as never).catch(() => null);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: R1 } })).url).toBe('https://src1.test');
    });

    it('diff honours the scope: an out-of-scope row is 404', async () => {
      const f = await mkFork();
      await push(owner, wsA, [req(R1, ROOT, { name: 'One', url: 'https://src1.test' })]);
      await push(owner, wsB, [req(fid(f.id, R1), fid(f.id, ROOT), { name: 'One', url: 'https://fk1.test' })]);
      expect(await ctl.forkDiff(owner, f.id, { rowId: R1 } as never)).toMatchObject({ rowId: R1 });
      expect(await errOf(ctl.forkDiff(owner, f.id, { rowId: R1, scopeCollectionId: SUB } as never))).toMatchObject({ status: 404 });
    });

    it('scoped merge into a folder-locked target aborts whole and writes nothing', async () => {
      const f = await mkFork();
      await push(owner, wsB, [req(fid(f.id, R2), fid(f.id, SUB), { name: 'Two', url: 'https://l.test' })]);
      await ctl.folderAccess(owner, { workspaceId: wsA, collectionId: SUB, editors: [owner.id] } as never);
      const p = await ctl.forkPreview(ed, f.id, { direction: 'toSource', scopeCollectionId: SUB } as never);
      const rev = await cur(wsA);
      expect(await errOf(ctl.forkMerge(ed, f.id, { direction: 'toSource', sourceRevision: p.sourceRevision, forkRevision: p.forkRevision, resolutions: [], scopeCollectionId: SUB } as never))).toMatchObject({ code: 'FOLDER_READ_ONLY', status: 403 });
      expect(await cur(wsA)).toBe(rev);
    });
  });
});
