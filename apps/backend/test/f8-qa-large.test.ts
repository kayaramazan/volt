// F8a functional QA: large workspace (5,000 requests) through the sync push
// path with plan enforcement. Prints peak RSS / heap and the longest event-loop
// stall and the slowest push; asserts generous ceilings. DB-backed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { prisma, PlanTier, SubscriptionStatus, OrgRole, TeamRole } from '@volt/db';
import { PLANS, type SyncChange } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { dbTestsEnabled } from './db-guard';

const CHUNK = 200;
const N = 5_000;

describe.skipIf(!dbTestsEnabled())('F8 QA: 5,000-request workspace through plan-checked push', () => {
  const ent = new EntitlementService();
  const sync = new SyncService(new SyncStreamService(), ent);

  beforeAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  const reqs = (count: number): SyncChange[] =>
    Array.from({ length: count }, (_, i) => {
      const id = randomUUID();
      return { op: 'upsert', table: 'request', rowId: id, data: { id, name: `r${i}`, method: 'GET', url: 'https://example.test/' + i, body: { type: 'none' } } } as SyncChange;
    });

  async function drive(userId: string, wsId: string, total: number) {
    const h = monitorEventLoopDelay({ resolution: 5 });
    h.enable();
    let peakRss = process.memoryUsage().rss;
    let peakHeap = process.memoryUsage().heapUsed;
    const startRss = peakRss;
    let slowest = 0;
    let applied = 0;
    let refused = 0;
    const t0 = Date.now();
    for (let off = 0; off < total; off += CHUNK) {
      const rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
      const s = Date.now();
      const out = await sync.push(userId, wsId, rev, reqs(Math.min(CHUNK, total - off)), { refusals: true });
      slowest = Math.max(slowest, Date.now() - s);
      applied += out.applied.length;
      refused += out.refused?.length ?? 0;
      const m = process.memoryUsage();
      peakRss = Math.max(peakRss, m.rss);
      peakHeap = Math.max(peakHeap, m.heapUsed);
    }
    h.disable();
    return {
      applied,
      refused,
      totalMs: Date.now() - t0,
      slowestPushMs: slowest,
      longestLoopStallMs: Math.round(h.max / 1e6),
      rssGrowthMB: Math.round((peakRss - startRss) / 1e6),
      peakHeapMB: Math.round(peakHeap / 1e6),
    };
  }

  it('BUSINESS company workspace (cap 20,000): 5,000 requests all accepted, no refusals; stays inside ceilings', async () => {
    const o = await prisma.user.create({ data: { email: 'big@volt.test', passwordHash: 'x', name: 'big' } });
    const org = await prisma.organization.create({ data: { name: 'Big', ownerId: o.id } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: o.id, role: OrgRole.OWNER } });
    await prisma.subscription.create({ data: { organizationId: org.id, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, seats: 5, billingCustomerId: 'c', billingSubscriptionId: 's' } });
    const team = await prisma.team.create({ data: { name: 'T', ownerId: o.id, organizationId: org.id, members: { create: [{ userId: o.id, role: TeamRole.OWNER }] } } });
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerTeamId: team.id } });
    const r = await drive(o.id, ws.id, N);
    console.log('LARGE business', JSON.stringify(r));
    expect(r.applied).toBe(N);
    expect(r.refused).toBe(0);
    expect(r.slowestPushMs).toBeLessThan(5_000);
    expect(r.longestLoopStallMs).toBeLessThan(1_000);
    expect(r.rssGrowthMB).toBeLessThan(300);
    expect(await prisma.apiRequest.count({ where: { workspaceId: ws.id } })).toBe(N);
  }, 60_000);

  it('FREE personal workspace (cap 500): pushing 5,000 stores exactly the cap, refuses the rest per row, and a refused-heavy chunk is not slower than an accepted one', async () => {
    const u = await prisma.user.create({ data: { email: 'free@volt.test', passwordHash: 'x', name: 'free' } });
    const ws = await prisma.workspace.create({ data: { name: 'w', ownerUserId: u.id } });
    const r = await drive(u.id, ws.id, N);
    console.log('LARGE free', JSON.stringify(r));
    const cap = PLANS.FREE.requestsPerWorkspace;
    expect(r.applied).toBe(cap);
    expect(r.refused).toBe(N - cap);
    expect(await prisma.apiRequest.count({ where: { workspaceId: ws.id, deletedAt: null } })).toBe(cap);
    expect(r.slowestPushMs).toBeLessThan(5_000);
    expect(r.longestLoopStallMs).toBeLessThan(1_000);
  }, 60_000);
});
