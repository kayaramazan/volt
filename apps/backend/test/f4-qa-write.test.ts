// F4 functional QA (independent of the developers' change-history.test.ts):
// secrets never reach Postgres, coalescing boundaries, retention and bounded
// pruning, entry size caps. DB-backed: pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole, OrgRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { HISTORY_FIELD_PREVIEW_BYTES, PLANS, type SyncChange, type SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { CHANGE_BEFORE_MAX_BYTES, COALESCE_WINDOW_MS, PRUNE_BATCH } from '../src/sync/change-log';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F4 QA: write path', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);

  let alice: RequestUser;
  let bob: RequestUser;
  let carol: RequestUser;
  let wsId: string;

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async (ws = wsId) => (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision.toString();
  const push = async (u: RequestUser, changes: SyncChange[], ws = wsId) =>
    ctl.push(u, { workspaceId: ws, baseRevision: await cur(ws), changes } as SyncPushInput);
  const req = (id: string, data: Record<string, unknown>): SyncChange => ({
    op: 'upsert',
    table: 'request',
    rowId: id,
    data: { id, name: 'R', method: 'GET', url: 'u0', ...data },
  });
  const del = (table: SyncChange['table'], id: string): SyncChange => ({ op: 'delete', table, rowId: id } as SyncChange);
  const env = (id: string, variables: unknown[], name = 'Env'): SyncChange => ({ op: 'upsert', table: 'environment', rowId: id, data: { id, name, variables } });
  const coll = (id: string, data: Record<string, unknown>): SyncChange => ({ op: 'upsert', table: 'collection', rowId: id, data: { id, name: 'C', ...data } });
  const globals = (variables: unknown[], ws = wsId): SyncChange => ({ op: 'upsert', table: 'globals', rowId: ws, data: { id: ws, variables } });
  const entries = (rowId: string) => prisma.changeLog.findMany({ where: { rowId }, orderBy: { revision: 'asc' } });
  const ageEntries = (rowId: string, ms: number) =>
    prisma.$executeRaw`UPDATE change_log SET at = at - (${ms}::int * interval '1 millisecond') WHERE row_id = ${rowId}::uuid`;
  const v = (key: string, value: string, secret: unknown = false, extra: Record<string, unknown> = {}) => ({ key, value, secret, ...extra });

  /** Rows (over every public table) whose text form contains `needle`. */
  async function dbHits(needle: string): Promise<Record<string, number>> {
    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    const out: Record<string, number> = {};
    for (const { table_name } of tables) {
      const r = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "${table_name}" x WHERE x::text LIKE $1`, `%${needle}%`);
      if (r[0]!.n) out[table_name] = r[0]!.n;
    }
    return out;
  }

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    alice = await mkUser('Alice');
    bob = await mkUser('Bob');
    carol = await mkUser('Carol');
    const team = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: alice.id,
        members: { create: [{ userId: alice.id, role: TeamRole.OWNER }, { userId: bob.id, role: TeamRole.EDITOR }, { userId: carol.id, role: TeamRole.EDITOR }] },
      },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    await prisma.$disconnect();
  });

  // ───────────────── (1) secrets ─────────────────

  describe('secrets: no secret value anywhere in Postgres', () => {
    const TOK = (n: string) => `QA-SECRET-${n}-${randomUUID().slice(0, 8)}`;

    it('scripted sequence over environments, globals and collections (incl. flip in one push, flip after undelete, flip over a coalescible entry, truthy-string flags, localValue)', async () => {
      const t = Object.fromEntries(
        ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'G1', 'G2', 'G3', 'C1', 'C2', 'C3', 'L1', 'L2', 'L3', 'F_ENV', 'F_GLB', 'F_COL', 'F_SAME', 'F_UNDEL', 'F_COAL', 'F_STR'].map((k) => [k, TOK(k)]),
      ) as Record<string, string>;
      const e1 = randomUUID(), e2 = randomUUID(), e3 = randomUUID(), e4 = randomUUID(), c1 = randomUUID(), c2 = randomUUID();

      // E1: secret from the start (with a localValue), plain, edits by 3 authors, then flip
      await push(alice, [env(e1, [v('tok', t.E1!, true, { localValue: t.L1 }), v('plain', t.F_ENV!), v('n', t.E2!, false, { localValue: t.L2 })])]);
      await push(bob, [env(e1, [v('tok', t.E3!, true), v('plain', t.F_ENV!), v('n', 'x')])]);
      await push(carol, [env(e1, [v('tok', t.E4!, true), v('plain', t.F_ENV! + '-edit'), v('n', 'y')])]);
      await push(alice, [env(e1, [v('tok', t.E4!, true), v('plain', t.F_ENV!), v('n', 'y')])]);
      await push(alice, [env(e1, [v('tok', t.E4!, true), v('plain', t.F_ENV!, true), v('n', 'z')])]); // flip, coalesced with the line above

      // E2: flip in the same push as another edit of the same row (two changes of one row)
      await push(alice, [env(e2, [v('k', t.F_SAME!)])]);
      await push(bob, [env(e2, [v('k', t.F_SAME! + '2')], 'Env2'), env(e2, [v('k', t.F_SAME!, true)], 'Env2')]);

      // E3: flip while the previous entry of the same author is still coalescible
      await push(carol, [env(e3, [v('k', 'a')])]);
      await push(carol, [env(e3, [v('k', t.F_COAL!)])]); // update entry holds 'a'
      await push(carol, [env(e3, [v('k', t.F_COAL!, true)])]); // flips; coalesces into the entry above

      // E4: flip after a soft delete + undelete; secret flag as a truthy string / number
      await push(alice, [env(e4, [v('a', t.F_UNDEL!), v('b', t.F_STR!), v('c', t.E5!, 'true')])]);
      await push(alice, [del('environment', e4)]);
      await push(bob, [env(e4, [v('a', t.F_UNDEL!, true), v('b', t.F_STR!, 1), v('c', t.E5!, 'true')])]);

      // globals
      await push(alice, [globals([v('g', t.F_GLB!), v('gs', t.G1!, true, { localValue: t.L3 })])]);
      await push(bob, [globals([v('g', t.F_GLB!), v('gs', t.G2!, true), v('k', '1')])]);
      await push(carol, [globals([v('g', t.F_GLB!, true), v('gs', t.G3!, true), v('k', '2')])]);

      // collections (folder variables), plus a flip via a different author
      await push(alice, [coll(c1, { variables: [v('cv', t.F_COL!), v('cs', t.C1!, true)] })]);
      await push(bob, [coll(c1, { name: 'C2', variables: [v('cv', t.F_COL!), v('cs', t.C2!, true)] })]);
      await push(carol, [coll(c1, { name: 'C3', variables: [v('cv', t.F_COL!, true), v('cs', t.C3!, true)] })]);
      await push(alice, [coll(c2, { variables: [v('x', t.E6!, true)] })]);

      // secret → plain → secret by the same author (the plain value typed in between is a flip target)
      const typed = TOK('TYPED');
      await push(alice, [env(randomUUID(), [v('s', typed, true)])]);

      for (const [name, tok] of Object.entries(t)) {
        const hits = await dbHits(tok);
        expect(hits, `${name} (${tok}) found in ${JSON.stringify(hits)}`).toEqual({});
      }
      expect(await dbHits(typed)).toEqual({});
      expect(await dbHits('localValue')).toEqual({});
      expect(await prisma.changeLog.count()).toBeGreaterThan(8);
      expect(await prisma.conflictLog.count()).toBe(0);
    });

    it('a variable typed plain, then marked secret by someone else: its old plaintext is gone from entries, history API, entry detail (full) and pull', async () => {
      const id = randomUUID();
      const P = TOK('PLAIN-THEN-SECRET');
      await push(alice, [env(id, [v('k', P)])]);
      await push(bob, [env(id, [v('k', P), v('other', '1')])]);
      await push(carol, [env(id, [v('k', P, true), v('other', '1')])]);
      expect(await dbHits(P)).toEqual({});
      const page = await ctl.historyList(alice, wsId, 'environment', id);
      let blob = JSON.stringify(page);
      for (const e of page.entries) {
        blob += JSON.stringify(await ctl.historyEntry(alice, wsId, 'environment', id, e.revision, 'true'));
      }
      blob += JSON.stringify(await ctl.pull(alice, wsId, '0'));
      expect(blob).not.toContain(P);
    });

    it('restore across a flip never resurrects the plaintext (no leak); asOf before the flip purged era is refused when an earlier entry holds it', async () => {
      const id = randomUUID();
      const P = TOK('RESTORE');
      await push(alice, [env(id, [v('k', P)])]);
      const revPlain = BigInt(await cur());
      await push(bob, [env(id, [v('k', P), v('z', '0')])]);
      await push(carol, [env(id, [v('k', P, true), v('z', '0')])]); // flip: bob's earlier entry loses `variables`
      await push(carol, [env(id, [v('k', P, true), v('z', '1')])]);
      const bobEntry = (await entries(id)).find((e) => e.actorId === bob.id)!;
      expect(bobEntry.omitted).toContain('variables');
      // asOf = bob's entry - 1 needs the era the purge removed
      expect(await errOf(ctl.historyRestore(alice, { workspaceId: wsId, table: 'environment', rowId: id, asOf: (bobEntry.revision - 1n).toString() }))).toMatchObject({ code: 'HISTORY_UNAVAILABLE', status: 422 });
      expect(revPlain).toBeGreaterThan(0n);
      expect(await dbHits(P)).toEqual({});
    });

    it('KNOWN DEFECT: restoring to the version just before a flip must not turn the secret variable into a plain empty one', async () => {
      const id = randomUUID();
      const P = TOK('RESTORE-FLAG');
      await push(alice, [env(id, [v('k', P)])]);
      const revPlain = await cur();
      await push(bob, [env(id, [v('k', P, true)])]); // flip, no earlier entry besides the create
      await ctl.historyRestore(alice, { workspaceId: wsId, table: 'environment', rowId: id, asOf: revPlain });
      const row = await prisma.environment.findUniqueOrThrow({ where: { id } });
      expect(await dbHits(P)).toEqual({});
      // desired: still secret (or the restore is refused); actual: { key: 'k', value: '', secret: false }
      expect((row.variables as Array<{ secret?: boolean }>)[0]!.secret).toBe(true);
    });

    it('purge gaps found by review: plain -> empty -> secret, plain -> removed -> re-added as secret, plain -> renamed key marked secret: no plaintext left in change_log', async () => {
      const A = TOK('GAP-EMPTY'), B = TOK('GAP-DELETE'), C = TOK('GAP-RENAME');
      const e1 = randomUUID(), e2 = randomUUID(), e3 = randomUUID();
      await push(alice, [env(e1, [v('x', A)]), env(e2, [v('x', B)]), env(e3, [v('a', C)])]);
      await push(bob, [env(e1, [v('x', '')]), env(e2, [v('y', '1')]), env(e3, [v('a', C), v('z', '1')])]);
      await push(carol, [env(e1, [v('x', '', true)]), env(e2, [v('x', '', true), v('y', '1')]), env(e3, [v('b', '', true), v('z', '1')])]);
      for (const t of [A, B, C]) expect(await dbHits(t), t).toEqual({});
    });

    it('history table pushes (request history with auth headers) make no change_log entry and no secret leaks via change_log', async () => {
      const hid = randomUUID();
      const H = TOK('HISTORY-BODY');
      await push(alice, [
        { op: 'upsert', table: 'history', rowId: hid, data: { id: hid, method: 'GET', url: 'https://x.test', requestHeaders: [{ key: 'Authorization', value: H }], timestamp: new Date().toISOString() } } as unknown as SyncChange,
      ]);
      expect(await prisma.changeLog.count({ where: { rowId: hid } })).toBe(0);
      const n = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int n FROM change_log WHERE before::text LIKE $1`, `%${H}%`);
      expect(n[0]!.n).toBe(0);
    });

    it('a flip across 300 rows in one push stays bounded: one purge UPDATE per row, push finishes quickly', async () => {
      const ids = Array.from({ length: 300 }, () => randomUUID());
      const P = TOK('BULK');
      await push(alice, ids.map((id) => env(id, [v('k', P)])));
      await push(bob, ids.map((id) => env(id, [v('k', P), v('j', '1')])));
      const s = Date.now();
      await push(carol, ids.map((id) => env(id, [v('k', P, true), v('j', '1')])));
      const ms = Date.now() - s;
      console.log('F4QA flip 300 rows ms', ms);
      expect(await dbHits(P)).toEqual({});
      expect(ms).toBeLessThan(10_000);
    });
  });

  // ───────────────── (3) coalescing ─────────────────

  describe('coalescing', () => {
    it('boundary: same author 9m50s later joins the entry, 10m10s later starts a new one; at and revision move up; older before wins', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'u0' })]);
      await push(bob, [req(id, { url: 'u1' })]);
      const first = (await entries(id))[1]!;
      await ageEntries(id, COALESCE_WINDOW_MS - 10_000); // 9m50s old
      await push(bob, [req(id, { url: 'u2', name: 'N' })]);
      let e = await entries(id);
      expect(e).toHaveLength(2);
      expect(e[1]).toMatchObject({ op: 'update', actorId: bob.id });
      expect([...e[1]!.fields].sort()).toEqual(['name', 'url']);
      expect(e[1]!.before).toEqual({ url: 'u0', name: 'R' }); // before of the url edit is the one before bob's first
      expect(e[1]!.revision).toBe(BigInt(await cur()));
      expect(e[1]!.revision).toBeGreaterThan(first.revision);
      expect(e[1]!.at.getTime()).toBeGreaterThanOrEqual(first.at.getTime()); // moved to now, not 9m50s earlier
      await ageEntries(id, COALESCE_WINDOW_MS + 10_000); // 10m10s old
      await push(bob, [req(id, { url: 'u3' })]);
      e = await entries(id);
      expect(e).toHaveLength(3);
      expect(e[2]!.before).toEqual({ url: 'u2', name: 'N' }); // req() resets name to R
    });

    it('interleaved authors: A,A,B,A,A gives 3 entries; A,B,A,B gives 4; the value B overwrote is kept in B\'s entry', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'a0' })]); // create
      await push(alice, [req(id, { url: 'a1' })]);
      await push(alice, [req(id, { url: 'a2' })]);
      await push(bob, [req(id, { url: 'b1' })]);
      await push(alice, [req(id, { url: 'a3' })]);
      await push(alice, [req(id, { url: 'a4' })]);
      const e = await entries(id);
      expect(e.map((x) => [x.op, x.actorId])).toEqual([['create', alice.id], ['update', alice.id], ['update', bob.id], ['update', alice.id]]);
      expect(e[1]!.before).toEqual({ url: 'a0' }); // a0 -> a2 coalesced
      expect(e[2]!.before).toEqual({ url: 'a2' }); // bob overwrote alice's a2: still recorded
      expect(e[3]!.before).toEqual({ url: 'b1' }); // alice overwrote bob's b1: still recorded

      const id2 = randomUUID();
      await push(alice, [req(id2, { url: '0' })]);
      for (const [u, val] of [[alice, '1'], [bob, '2'], [alice, '3'], [bob, '4']] as const) await push(u, [req(id2, { url: val })]);
      expect(await prisma.changeLog.count({ where: { rowId: id2 } })).toBe(5);
    });

    it('create, delete, undelete and restore entries are never coalesced into; a no-change push leaves the clock alone', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'a0' })]); // create
      await push(alice, [req(id, { url: 'a1' })]); // update (new entry: latest is a create)
      await push(alice, [del('request', id)]); // delete
      await push(alice, [req(id, { url: 'a2' })]); // undelete = create
      await push(alice, [req(id, { url: 'a3' })]); // update, new entry (latest is create)
      const before = await entries(id);
      expect(before.map((x) => x.op)).toEqual(['create', 'update', 'delete', 'create', 'update']);
      const t0 = before.at(-1)!.at.getTime();
      await ageEntries(id, 60_000);
      await push(alice, [req(id, { url: 'a3' })]); // identical: nothing
      const after = await entries(id);
      expect(after).toHaveLength(5);
      expect(after.at(-1)!.at.getTime()).toBe(t0 - 60_000);
      // an own update right after a restore is its own entry
      const rs = await ctl.historyRestore(alice, { workspaceId: wsId, table: 'request', rowId: id, asOf: before[1]!.revision.toString() });
      expect(rs.applied).toHaveLength(1);
      await push(alice, [req(id, { url: 'a9' })]);
      const ops = (await entries(id)).map((x) => x.op);
      expect(ops.slice(-2)).toEqual(['restore', 'update']);
    });

    it('two changes of one row in one push make one entry; changes of 200 different rows make 200 entries (one batched write)', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'a0' })]);
      await push(bob, [req(id, { url: 'b1' }), req(id, { url: 'b2', name: 'X' })]);
      const e = await entries(id);
      expect(e).toHaveLength(2);
      expect(e[1]!.before).toEqual({ url: 'a0', name: 'R' });
      const rows = Array.from({ length: 200 }, () => randomUUID());
      await push(alice, rows.map((r) => req(r, {})));
      expect(await prisma.changeLog.count({ where: { rowId: { in: rows } } })).toBe(200);
    });
  });

  describe('concurrency', () => {
    it('40 parallel pushes from two authors on one row (409 pull-then-retry): the log stays a consistent chain and the first version is restorable', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'start' })]);
      const first = BigInt(await cur());
      const pushed = new Set<string>(['start']);
      const one = async (u: RequestUser, n: number) => {
        const url = `p${n}`;
        for (let attempt = 0; attempt < 60; attempt++) {
          try {
            await ctl.push(u, { workspaceId: wsId, baseRevision: await cur(), changes: [req(id, { url })] } as SyncPushInput);
            pushed.add(url);
            return;
          } catch (e) {
            if (!(e instanceof AppError) || e.status !== 409) throw e;
          }
        }
        throw new Error('retry budget exhausted');
      };
      await Promise.all(Array.from({ length: 40 }, (_, n) => one(n % 2 ? bob : alice, n)));
      const e = await entries(id);
      expect(e.length).toBeGreaterThan(1);
      expect(e.every((x, i) => i === 0 || x.revision > e[i - 1]!.revision)).toBe(true);
      // every recorded before-value is a url somebody really pushed
      for (const x of e.slice(1)) expect(pushed.has((x.before as { url: string }).url)).toBe(true);
      // the author changes between consecutive entries (same-author runs are coalesced)
      for (let i = 2; i < e.length; i++) expect(e[i]!.actorId).not.toBe(e[i - 1]!.actorId);
      await ctl.historyRestore(alice, { workspaceId: wsId, table: 'request', rowId: id, asOf: first.toString() });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).url).toBe('start');
    }, 60_000);
  });

  // ───────────────── (2) retention ─────────────────

  describe('retention', () => {
    const seed = (ws: string, rowId: string, ageDays: number[], actor = alice.id) =>
      prisma.changeLog.createMany({
        data: ageDays.map((d, i) => ({ workspaceId: ws, table: 'request', rowId, revision: BigInt(i + 1), op: 'update', actorId: actor, at: new Date(Date.now() - d * DAY), fields: ['name'], before: { name: `d${d}` }, omitted: [] })),
      });

    it('company workspace: BUSINESS org keeps 90 days, a company with no subscription keeps the Free 7', async () => {
      const mkOrg = async (tier: PlanTier | null, name: string) => {
        const o = await mkUser(name);
        const org = await prisma.organization.create({ data: { name, ownerId: o.id } });
        await prisma.organizationMember.create({ data: { organizationId: org.id, userId: o.id, role: OrgRole.OWNER } });
        if (tier) await prisma.subscription.create({ data: { organizationId: org.id, plan: tier, status: SubscriptionStatus.ACTIVE, seats: 3, billingCustomerId: `c_${name}`, billingSubscriptionId: `s_${name}` } });
        const team = await prisma.team.create({ data: { name, ownerId: o.id, organizationId: org.id, members: { create: [{ userId: o.id, role: TeamRole.OWNER }] } } });
        const ws = await prisma.workspace.create({ data: { name, ownerTeamId: team.id } });
        return { o, ws };
      };
      const biz = await mkOrg(PlanTier.BUSINESS, 'biz');
      const free = await mkOrg(null, 'free');
      for (const x of [biz, free]) await seed(x.ws.id, randomUUID(), [1, 6, 8, 29, 31, 89, 91]);
      const rowB = (await prisma.changeLog.findFirstOrThrow({ where: { workspaceId: biz.ws.id } })).rowId;
      const rowF = (await prisma.changeLog.findFirstOrThrow({ where: { workspaceId: free.ws.id } })).rowId;
      const pb = await ctl.historyList(biz.o, biz.ws.id, 'request', rowB);
      const pf = await ctl.historyList(free.o, free.ws.id, 'request', rowF);
      expect([pb.retentionDays, pb.entries.length]).toEqual([PLANS.BUSINESS.changeHistoryDays, 6]);
      expect([pf.retentionDays, pf.entries.length]).toEqual([PLANS.FREE.changeHistoryDays, 2]);
      expect(pf.accountKind).toBe('org');
    });

    it('downgrade: during grace a push prunes nothing; after grace the same push prunes to the Free window (no read needed)', async () => {
      const owner = await mkUser('Own');
      const ws = await prisma.workspace.create({ data: { name: 'p', ownerUserId: owner.id } });
      const sub = await prisma.subscription.create({
        data: { userId: owner.id, plan: PlanTier.PRO, status: SubscriptionStatus.PAST_DUE, graceUntil: new Date(Date.now() + DAY), billingCustomerId: 'c', everPaidAt: new Date(Date.now() - 50 * DAY) } as never,
      });
      const row = randomUUID();
      await seed(ws.id, row, [1, 6, 8, 20, 29, 31, 60]);
      await push(owner, [req(randomUUID(), {})], ws.id);
      expect(await prisma.changeLog.count({ where: { rowId: row } })).toBe(5); // 31 and 60 days are outside Pro's 30 already
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) } });
      await push(owner, [req(randomUUID(), {})], ws.id);
      expect(await prisma.changeLog.count({ where: { rowId: row } })).toBe(2);
    });

    it('pruning: at most 500 per push and per read, scoped to the workspace, oldest first; the unpruned remainder is hidden at read time', async () => {
      const other = await prisma.workspace.create({ data: { name: 'o', ownerTeamId: (await prisma.team.findFirstOrThrow()).id } });
      const row = randomUUID();
      const n = PRUNE_BATCH * 2 + 100;
      await prisma.changeLog.createMany({
        data: Array.from({ length: n }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId: row, revision: BigInt(i + 1), op: 'update', actorId: alice.id, at: new Date(Date.now() - (500 - i / 10) * DAY), fields: ['name'], before: { name: `n${i}` }, omitted: [] })),
      });
      const otherRow = randomUUID();
      await prisma.changeLog.createMany({
        data: Array.from({ length: 50 }, (_, i) => ({ workspaceId: other.id, table: 'request', rowId: otherRow, revision: BigInt(i + 1), op: 'update', actorId: alice.id, at: new Date(Date.now() - 400 * DAY), fields: [], omitted: [] })),
      });
      await push(alice, [req(randomUUID(), {})]);
      expect(await prisma.changeLog.count({ where: { rowId: row } })).toBe(n - PRUNE_BATCH);
      // oldest first: the survivors' minimum revision is 501
      expect((await prisma.changeLog.findFirstOrThrow({ where: { rowId: row }, orderBy: { revision: 'asc' } })).revision).toBe(501n);
      expect(await prisma.changeLog.count({ where: { rowId: otherRow } })).toBe(50); // another workspace untouched
      // 600 expired rows still stored: none is readable
      const page = await ctl.historyList(alice, wsId, 'request', row);
      expect(page.entries).toHaveLength(0);
      expect(await errOf(ctl.historyEntry(alice, wsId, 'request', row, '700'))).toMatchObject({ status: 404 });
    });

    it('no timer, interval or cron anywhere in the history write/read code', () => {
      const dir = path.resolve(__dirname, '../src/sync');
      for (const f of ['change-log.ts', 'change-history.service.ts', 'sync.service.ts', 'sync.module.ts', 'sync.controller.ts']) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8');
        expect(src, f).not.toMatch(/setInterval|setTimeout|@Cron|@Interval|ScheduleModule|\.unref\(\)/);
      }
    });
  });

  // ───────────────── (8) size caps ─────────────────

  describe('size caps', () => {
    const big = (n: number) => 'x'.repeat(n);

    it('three 100 KB fields: the first two fit the 256 KB cap, the third is listed in omitted; entry JSON stays <= 256 KB', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { preRequestScript: big(100_000), postResponseScript: big(100_000), description: big(100_000) })]);
      await push(bob, [req(id, { preRequestScript: 'p1', postResponseScript: 'q1', description: 'd1' })]);
      const e = (await entries(id))[1]!;
      expect(e.fields.length).toBe(3);
      expect(e.omitted).toHaveLength(1);
      expect(Buffer.byteLength(JSON.stringify(e.before), 'utf8')).toBeLessThanOrEqual(CHANGE_BEFORE_MAX_BYTES);
      expect(Object.keys(e.before as object).length + e.omitted.length).toBe(3);
    });

    it('a single field of exactly the cap minus overhead is stored, one byte more is omitted', async () => {
      const id = randomUUID();
      // JSON string adds 2 quotes; key + 4 + the 2-byte envelope are counted by boundBefore
      const room = CHANGE_BEFORE_MAX_BYTES - 2 - ('description'.length + 4) - 2;
      await push(alice, [req(id, { description: big(room) })]);
      await push(bob, [req(id, { description: 'd2' })]);
      let e = (await entries(id))[1]!;
      expect(e.omitted).toEqual([]);
      expect(Object.keys(e.before as object)).toEqual(['description']);
      const id2 = randomUUID();
      await push(alice, [req(id2, { description: big(room + 1) })]);
      await push(bob, [req(id2, { description: 'd2' })]);
      e = (await entries(id2))[1]!;
      expect(e.omitted).toEqual(['description']);
    });

    it('entry preview: 20 KB cut on a multibyte boundary is valid text; full=1 returns the whole value; arrays/objects become the JSON prefix', async () => {
      const id = randomUUID();
      const emoji = '€'.repeat(10_000); // 30 KB of 3-byte chars
      await push(alice, [req(id, { description: emoji, headers: Array.from({ length: 600 }, (_, i) => ({ key: `K${i}`, value: 'v'.repeat(60), enabled: true })) })]);
      await push(bob, [req(id, { description: 'x', headers: [] })]);
      const rev = (await entries(id))[1]!.revision.toString();
      const cut = await ctl.historyEntry(alice, wsId, 'request', id, rev);
      expect(cut.truncated.sort()).toEqual(['before.description', 'before.headers']);
      const d = (cut.before as Record<string, unknown>).description as string;
      expect(Buffer.byteLength(d, 'utf8')).toBeLessThanOrEqual(HISTORY_FIELD_PREVIEW_BYTES + 3);
      expect(typeof (cut.before as Record<string, unknown>).headers).toBe('string');
      const full = await ctl.historyEntry(alice, wsId, 'request', id, rev, '1');
      expect(full.truncated).toEqual([]);
      expect((full.before as Record<string, unknown>).description).toBe(emoji);
      expect(Array.isArray((full.before as Record<string, unknown>).headers)).toBe(true);
    });

    it('a value of exactly 20 KB of JSON is not truncated, one byte more is', async () => {
      for (const [extra, trunc] of [[0, []], [1, ['before.description']]] as const) {
        const id = randomUUID();
        await push(alice, [req(id, { description: 'y'.repeat(HISTORY_FIELD_PREVIEW_BYTES - 2 + extra) })]); // + 2 quotes
        await push(bob, [req(id, { description: 'z' })]);
        const e = (await entries(id))[1]!;
        const r = await ctl.historyEntry(alice, wsId, 'request', id, e.revision.toString());
        expect(r.truncated).toEqual(trunc);
      }
    });
  });
});
