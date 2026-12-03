// BASELINE (change-log write and prune stubbed out) for f4-qa-large.test.ts: shows what F4 adds.
// F4 functional QA: large workspace (5,000 requests) through the change-log
// write path. Prints server-process peak RSS / heap, longest event-loop stall,
// slowest push, change_log rows and bytes, pull time. Asserts generous
// ceilings (SYNC_PUSH_TX_TIMEOUT_MS). DB-backed: pnpm test:db.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { prisma, TeamRole } from '@volt/db';
import { PUSH_MAX_CHANGES, type SyncChange } from '@volt/shared';
import { SyncService, SYNC_PUSH_TX_TIMEOUT_MS } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { dbTestsEnabled } from './db-guard';

const N = 5_000;

vi.mock('../src/sync/change-log', async (orig) => ({
  ...(await orig<typeof import('../src/sync/change-log')>()),
  writeChangeEntries: async () => {},
  pruneChangeLog: async () => 0,
}));

describe.skipIf(!dbTestsEnabled())('F4 QA baseline (no change log): 5,000-request workspace', () => {
  const sync = new SyncService(new SyncStreamService());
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

  it('baseline: initial push (200-change chunks), then a 500-change-chunk edit by another author, without change-log work', async () => {
    const a = await phase('BASELINE initial-200', alice, rows((i) => `https://api.test/${i}`), 200);
    const b = await phase('BASELINE edit-500', bob, rows((i) => `https://api.test/v2/${i}`), PUSH_MAX_CHANGES);
    expect(await prisma.apiRequest.count({ where: { workspaceId: ws } })).toBe(N);
    expect(a.changeLogRows + b.changeLogRows).toBe(0);
    expect(SYNC_PUSH_TX_TIMEOUT_MS).toBeGreaterThan(0);
  }, 180_000);
});
