// F4 functional QA: large workspace (5,000 requests) through the change-log
// write path. Prints server-process peak RSS / heap, longest event-loop stall,
// slowest push, change_log rows and bytes, pull time. Asserts generous
// ceilings (SYNC_PUSH_TX_TIMEOUT_MS). DB-backed: pnpm test:db.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { prisma, TeamRole } from '@volt/db';
import { PUSH_MAX_CHANGES, type SyncChange } from '@volt/shared';
import { SyncService, SYNC_PUSH_TX_TIMEOUT_MS } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { PRUNE_BATCH } from '../src/sync/change-log';
import { dbTestsEnabled } from './db-guard';

const N = 5_000;

describe.skipIf(!dbTestsEnabled())('F4 QA: 5,000-request workspace', () => {
  const sync = new SyncService(new SyncStreamService());
  const history = new ChangeHistoryService(sync);
  let alice: string, bob: string, ws: string;
  const ids = Array.from({ length: N }, () => randomUUID());

  beforeAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    alice = (await prisma.user.create({ data: { email: 'a@volt.test', passwordHash: 'x', name: 'A' } })).id;
    bob = (await prisma.user.create({ data: { email: 'b@volt.test', passwordHash: 'x', name: 'B' } })).id;
    const team = await prisma.team.create({ data: { name: 'T', ownerId: alice, members: { create: [{ userId: alice, role: TeamRole.OWNER }, { userId: bob, role: TeamRole.EDITOR }] } } });
    ws = (await prisma.workspace.create({ data: { name: 'big', ownerTeamId: team.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    await prisma.$disconnect();
  });

  const rows = (url: (i: number) => string, name = (i: number) => `request ${i}`): SyncChange[] =>
    ids.map(
      (id, i) =>
        ({
          op: 'upsert',
          table: 'request',
          rowId: id,
          data: {
            id,
            collectionId: null,
            name: name(i),
            method: 'POST',
            url: url(i),
            headers: Array.from({ length: 5 }, (_, h) => ({ key: `X-H${h}`, value: `value-${h}-${i}`, enabled: true })),
            queryParams: [{ key: 'q', value: String(i), enabled: true }],
            bodyType: 'json',
            body: { type: 'json', content: JSON.stringify({ i, pad: 'x'.repeat(900) }) },
            sortOrder: i,
          },
        }) as SyncChange,
    );

  async function phase(label: string, userId: string, changes: SyncChange[], chunk: number) {
    const h = monitorEventLoopDelay({ resolution: 5 });
    h.enable();
    let peakRss = process.memoryUsage().rss;
    let peakHeap = process.memoryUsage().heapUsed;
    const startRss = peakRss;
    let slowest = 0;
    const t0 = Date.now();
    for (let off = 0; off < changes.length; off += chunk) {
      const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision.toString();
      const s = Date.now();
      await sync.push(userId, ws, rev, changes.slice(off, off + chunk), { refusals: true });
      slowest = Math.max(slowest, Date.now() - s);
      const m = process.memoryUsage();
      peakRss = Math.max(peakRss, m.rss);
      peakHeap = Math.max(peakHeap, m.heapUsed);
    }
    h.disable();
    const size = await prisma.$queryRaw<Array<{ rows: number; bytes: bigint; total: bigint }>>`
      SELECT (SELECT count(*)::int FROM change_log) AS rows, pg_total_relation_size('change_log') AS bytes, pg_total_relation_size('api_requests') AS total`;
    const r = {
      label,
      chunk,
      totalMs: Date.now() - t0,
      slowestPushMs: slowest,
      longestLoopStallMs: Math.round(h.max / 1e6),
      rssGrowthMB: Math.round((peakRss - startRss) / 1e6),
      peakRssMB: Math.round(peakRss / 1e6),
      peakHeapMB: Math.round(peakHeap / 1e6),
      changeLogRows: size[0]!.rows,
      changeLogKB: Math.round(Number(size[0]!.bytes) / 1024),
      apiRequestsKB: Math.round(Number(size[0]!.total) / 1024),
    };
    console.log('F4QA LARGE', JSON.stringify(r));
    return r;
  }

  it('initial push of 5,000 requests in 200-change chunks: every row logged once as a create, within the transaction timeout', async () => {
    const r = await phase('initial-200', alice, rows((i) => `https://api.test/${i}`), 200);
    expect(await prisma.apiRequest.count({ where: { workspaceId: ws } })).toBe(N);
    expect(r.changeLogRows).toBe(N);
    expect((await prisma.changeLog.groupBy({ by: ['op'], _count: true })).map((g) => [g.op, g._count])).toEqual([['create', N]]);
    expect(r.slowestPushMs).toBeLessThan(SYNC_PUSH_TX_TIMEOUT_MS / 3);
    expect(r.longestLoopStallMs).toBeLessThan(1_000);
  }, 120_000);

  it('the same 5,000 rows pushed again unchanged: no entries, no growth', async () => {
    const before = await prisma.changeLog.count();
    const r = await phase('identical-200', alice, rows((i) => `https://api.test/${i}`), 200);
    expect(await prisma.changeLog.count()).toBe(before);
    expect(r.slowestPushMs).toBeLessThan(SYNC_PUSH_TX_TIMEOUT_MS / 3);
  }, 120_000);

  it('another author edits all 5,000: one update entry each (before holds only the changed fields); 500-change chunks (the maximum) stay inside the timeout', async () => {
    const before = await prisma.changeLog.count();
    const r = await phase('edit-by-other-500', bob, rows((i) => `https://api.test/v2/${i}`), PUSH_MAX_CHANGES);
    expect(await prisma.changeLog.count()).toBe(before + N);
    const sample = await prisma.changeLog.findFirstOrThrow({ where: { op: 'update' } });
    expect(sample.fields).toEqual(['url']);
    expect(Object.keys(sample.before as object)).toEqual(['url']);
    expect(r.slowestPushMs).toBeLessThan(SYNC_PUSH_TX_TIMEOUT_MS / 2);
    expect(r.longestLoopStallMs).toBeLessThan(1_000);
  }, 180_000);

  it('the same author edits again within 10 min: all 5,000 entries coalesce (UPDATE per entry), row count stays', async () => {
    const before = await prisma.changeLog.count();
    const r = await phase('coalesce-200', bob, rows((i) => `https://api.test/v3/${i}`, (i) => `renamed ${i}`), 200);
    expect(await prisma.changeLog.count()).toBe(before);
    const sample = await prisma.changeLog.findFirstOrThrow({ where: { op: 'update' } });
    expect([...sample.fields].sort()).toEqual(['name', 'url']);
    expect(r.slowestPushMs).toBeLessThan(SYNC_PUSH_TX_TIMEOUT_MS / 2);
  }, 180_000);

  it('pull of 5,000 rows with updatedBy, a history page of a row, and a bounded prune of 5,000 expired entries (500 per push)', async () => {
    const t0 = Date.now();
    const pull = await sync.pull(ws, '0', ['request']);
    const pullMs = Date.now() - t0;
    expect(pull.changes).toHaveLength(N);
    expect((pull.changes[0] as unknown as { updatedBy: { name: string } }).updatedBy.name).toBe('B');
    const t1 = Date.now();
    const page = await history.list(ws, 'request', ids[0]!);
    const listMs = Date.now() - t1;
    expect(page.entries).toHaveLength(2);
    console.log('F4QA LARGE pullMs', pullMs, 'historyListMs', listMs);

    await prisma.$executeRaw`UPDATE change_log SET at = now() - interval '400 days'`;
    const left: number[] = [];
    const probe = rows((j) => `https://api.test/p/${j}`)[0]!;
    const total = await prisma.changeLog.count();
    for (let i = 0; i < Math.ceil(total / PRUNE_BATCH) + 1; i++) {
      const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision.toString();
      await sync.push(alice, ws, rev, [probe], {});
      left.push(await prisma.changeLog.count({ where: { at: { lt: new Date(Date.now() - 30 * 86_400_000) } } }));
    }
    console.log('F4QA LARGE expired left after each push', JSON.stringify(left));
    expect(left[0]).toBe(total - PRUNE_BATCH);
    expect(left.at(-1)).toBe(0);
    expect(pullMs).toBeLessThan(10_000);
  }, 180_000);
});
