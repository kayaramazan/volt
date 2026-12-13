// F4-01..F4-03 (docs/decisions/F4.md): server change log, history API and
// restore. DB-backed: only runs under `pnpm test:db` (throwaway container).
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { HISTORY_FIELD_PREVIEW_BYTES, PLANS, type SyncChange, type SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { CHANGE_BEFORE_MAX_BYTES, PRUNE_BATCH } from '../src/sync/change-log';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { UserService } from '../src/user/user.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F4 change history', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);

  let alice: RequestUser; // owner
  let bob: RequestUser; // editor
  let carol: RequestUser; // editor
  let viewer: RequestUser;
  let outsider: RequestUser;
  let wsId: string;

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async (ws = wsId) => (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision.toString();
  const push = async (u: RequestUser, changes: SyncChange[], ws = wsId, refusals?: boolean) =>
    ctl.push(u, { workspaceId: ws, baseRevision: await cur(ws), changes, ...(refusals ? { refusals } : {}) } as SyncPushInput);
  const req = (id: string, data: Record<string, unknown>): SyncChange => ({
    op: 'upsert',
    table: 'request',
    rowId: id,
    data: { id, name: 'R', method: 'GET', url: 'https://a.test', ...data },
  });
  const env = (id: string, variables: unknown[], name = 'Env'): SyncChange => ({ op: 'upsert', table: 'environment', rowId: id, data: { id, name, variables } });
  const coll = (id: string, data: Record<string, unknown>): SyncChange => ({ op: 'upsert', table: 'collection', rowId: id, data: { id, name: 'C', ...data } });
  const globals = (variables: unknown[], ws = wsId): SyncChange => ({ op: 'upsert', table: 'globals', rowId: ws, data: { id: ws, variables } });
  const entries = (rowId: string) => prisma.changeLog.findMany({ where: { rowId }, orderBy: { revision: 'asc' } });
  const ageEntries = (rowId: string, ms: number) =>
    prisma.$executeRaw`UPDATE change_log SET at = at - (${ms}::int * interval '1 millisecond') WHERE row_id = ${rowId}::uuid`;
  const restore = (u: RequestUser, table: string, rowId: string, asOf: bigint | string, ws = wsId, expectedRevision?: string) =>
    ctl.historyRestore(u, { workspaceId: ws, table: table as never, rowId, asOf: asOf.toString(), ...(expectedRevision ? { expectedRevision } : {}) });
  const personalWs = (ownerUserId: string, createdAt = new Date()) =>
    prisma.workspace.create({ data: { name: 'p', ownerUserId, createdAt } });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    alice = await mkUser('Alice');
    bob = await mkUser('Bob');
    carol = await mkUser('Carol');
    viewer = await mkUser('Viewer');
    outsider = await mkUser('Outsider');
    const team = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: alice.id,
        members: {
          create: [
            { userId: alice.id, role: TeamRole.OWNER },
            { userId: bob.id, role: TeamRole.EDITOR },
            { userId: carol.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    await prisma.$disconnect();
  });

  // ───────────────── F4-01 writes ─────────────────

  describe('writes', () => {
    it('only changed fields are stored; an identical push makes no entry; same transaction as the row', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { headers: [{ key: 'A', value: '1', enabled: true }] })]);
      await push(alice, [req(id, { headers: [{ key: 'A', value: '1', enabled: true }] })]); // identical
      let e = await entries(id);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ op: 'create', actorId: alice.id, before: null, table: 'request', workspaceId: wsId });
      expect(e[0]!.revision).toBe(1n);

      await push(bob, [req(id, { url: 'https://b.test', headers: [{ key: 'A', value: '1', enabled: true }] })]);
      e = await entries(id);
      expect(e[1]).toMatchObject({ op: 'update', actorId: bob.id, fields: ['url'], before: { url: 'https://a.test' }, omitted: [] });
      expect(e[1]!.revision).toBe(BigInt(await cur()));
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).updatedBy).toBe(bob.id);
      expect(await prisma.conflictLog.count()).toBe(0);
    });

    it('coalescing: same author within 10 min is one entry (older before wins); another author always starts a new one; after 10 min a new one', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'u0' })]);
      await push(bob, [req(id, { url: 'u1' })]);
      await push(bob, [req(id, { url: 'u2', name: 'N' })]);
      await push(bob, [req(id, { url: 'u3', name: 'N' })]);
      let e = await entries(id);
      expect(e.map((x) => [x.op, x.actorId])).toEqual([['create', alice.id], ['update', bob.id]]);
      expect(e[1]!.before).toEqual({ url: 'u0', name: 'R' });
      expect(e[1]!.revision).toBe(4n); // moved up with the latest change

      await push(carol, [req(id, { url: 'u4', name: 'N' })]); // other author: never coalesced
      await push(bob, [req(id, { url: 'u5', name: 'N' })]); // bob again, but carol wrote in between
      e = await entries(id);
      expect(e.map((x) => x.actorId)).toEqual([alice.id, bob.id, carol.id, bob.id]);
      expect(e[2]!.before).toEqual({ url: 'u3' });

      await ageEntries(id, 11 * 60 * 1000);
      await push(bob, [req(id, { url: 'u6', name: 'N' })]);
      expect(await entries(id)).toHaveLength(5);
    });

    it('a refused write makes no entry: viewer push (403), plan-refused row, history table', async () => {
      const id = randomUUID();
      expect((await errOf(push(viewer, [req(id, {})])))?.status).toBe(403);
      // history rows never make entries
      const h = randomUUID();
      await push(alice, [{ op: 'upsert', table: 'history', rowId: h, data: { id: h } }, { op: 'delete', table: 'history', rowId: h }]);
      expect(await prisma.changeLog.count()).toBe(0);

      const ws = await personalWs(alice.id);
      await prisma.apiRequest.createMany({
        data: Array.from({ length: PLANS.FREE.requestsPerWorkspace }, () => ({ id: randomUUID(), workspaceId: ws.id, name: 'x', method: 'GET', url: '', revision: 0n })),
      });
      const out = await push(alice, [req(id, {})], ws.id, true);
      expect(out.refused).toHaveLength(1);
      expect(await prisma.changeLog.count()).toBe(0);
    });

    it('deletes are logged once; a row in a 5-row batch gets one entry per change; mocks are a field of the folder', async () => {
      const c = randomUUID();
      const m = { id: 'm1', name: 'm', method: 'GET', pathPattern: '/x', enabled: true, status: 200, headers: [], contentType: 'application/json', body: '', delayMs: 0 };
      await push(alice, [coll(c, { mocks: [] })]);
      await push(bob, [coll(c, { mocks: [m] })]);
      expect((await entries(c))[1]).toMatchObject({ fields: ['mocks'], before: { mocks: [] } });
      await push(bob, [{ op: 'delete', table: 'collection', rowId: c }]);
      await push(bob, [{ op: 'delete', table: 'collection', rowId: c }]); // already deleted: no entry
      expect((await entries(c)).map((x) => x.op)).toEqual(['create', 'update', 'delete']);
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: c } })).updatedBy).toBe(bob.id);
    });

    it('an entry over 256 KB lists the field in omitted; restore across it answers 422', async () => {
      const id = randomUUID();
      const big = 'x'.repeat(CHANGE_BEFORE_MAX_BYTES);
      await push(alice, [req(id, { body: { raw: big } })]);
      await push(bob, [req(id, { body: { raw: 'small' }, name: 'renamed' })]);
      const e = (await entries(id))[1]!;
      expect(e.fields).toEqual(['name', 'body']);
      expect(e.omitted).toEqual(['body']);
      expect(e.before).toEqual({ name: 'R' });
      expect((await errOf(restore(alice, 'request', id, e.revision - 1n)))).toMatchObject({ code: 'HISTORY_UNAVAILABLE', status: 422 });
    });
  });

  // ───────────────── secrets ─────────────────

  describe('secrets', () => {
    it('scripted secret / non-secret / flip-to-secret edits on environments, globals and collections leave no secret value in change_log', async () => {
      const e1 = randomUUID();
      const c1 = randomUUID();
      const secrets = ['SEC-ENV-1', 'SEC-ENV-2', 'FLIP-ENV-PLAIN', 'SEC-GLB-1', 'FLIP-GLB-PLAIN', 'SEC-COL-1', 'FLIP-COL-PLAIN', 'LOCAL-ONLY'];
      const v = (key: string, value: string, secret = false, extra: Record<string, unknown> = {}) => ({ key, value, secret, ...extra });

      // environment: secret from the start, a plain value, then edits, then a flip
      await push(alice, [env(e1, [v('tok', 'SEC-ENV-1', true, { localValue: 'LOCAL-ONLY' }), v('plain', 'FLIP-ENV-PLAIN')])]);
      await push(bob, [env(e1, [v('tok', 'SEC-ENV-2', true), v('plain', 'FLIP-ENV-PLAIN'), v('host', 'h1')])]);
      await push(bob, [env(e1, [v('tok', 'SEC-ENV-2', true), v('plain', 'FLIP-ENV-PLAIN'), v('host', 'h2')])]);
      await push(carol, [env(e1, [v('tok', 'x', true), v('plain', 'changed-plain'), v('host', 'h3')])]);
      await push(alice, [env(e1, [v('tok', 'x', true), v('plain', 'FLIP-ENV-PLAIN'), v('host', 'h3')])]);
      await push(alice, [env(e1, [v('tok', 'x', true), v('plain', 'FLIP-ENV-PLAIN', true), v('host', 'h4')])]); // flip (coalesced with the previous alice entry)

      // globals: plain then flip by another author
      await push(alice, [globals([v('g', 'FLIP-GLB-PLAIN'), v('gs', 'SEC-GLB-1', true)])]);
      await push(alice, [globals([v('g', 'FLIP-GLB-PLAIN'), v('gs', 'SEC-GLB-1', true), v('k', '1')])]);
      await push(bob, [globals([v('g', 'FLIP-GLB-PLAIN', true), v('gs', 'SEC-GLB-1', true), v('k', '2')])]);

      // collection (folder variables)
      await push(alice, [coll(c1, { variables: [v('cv', 'FLIP-COL-PLAIN'), v('cs', 'SEC-COL-1', true)] })]);
      await push(bob, [coll(c1, { name: 'C2', variables: [v('cv', 'FLIP-COL-PLAIN'), v('cs', 'SEC-COL-1', true)] })]);
      await push(carol, [coll(c1, { name: 'C3', variables: [v('cv', 'FLIP-COL-PLAIN', true), v('cs', 'SEC-COL-1', true)] })]);

      const dump = await prisma.$queryRawUnsafe<Array<{ t: string }>>(
        `SELECT coalesce(string_agg(coalesce(before::text, '') || array_to_string(fields, ',') || array_to_string(omitted, ','), ''), '') AS t FROM change_log`,
      );
      for (const s of secrets) expect(dump[0]!.t).not.toContain(s);
      expect(dump[0]!.t).not.toContain('localValue');
      expect(await prisma.changeLog.count()).toBeGreaterThan(6);

      // The flip purged older values of `variables`: restoring across it is refused.
      const envEntries = await entries(e1);
      expect(envEntries.filter((x) => x.revision < envEntries.at(-1)!.revision).every((x) => !x.before || !('variables' in (x.before as object)))).toBe(true);
      const before = envEntries.find((x) => x.actorId === carol.id)!;
      expect(before.omitted).toContain('variables');
      expect(await errOf(restore(alice, 'environment', e1, before.revision - 1n))).toMatchObject({ code: 'HISTORY_UNAVAILABLE', status: 422 });
    });
  });

  describe('secrets (review M2, S9)', () => {
    const v = (key: string, value: string, secret = false) => ({ key, value, secret });
    const hits = async (needle: string) =>
      Number(
        (
          await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*) AS n FROM change_log WHERE coalesce(before::text, '') LIKE $1`,
            `%${needle}%`,
          )
        )[0]!.n,
      );

    it('X=tok, then X blank, then X secret: tok is purged (environment, globals, collection)', async () => {
      const e = randomUUID();
      const c = randomUUID();
      await push(alice, [env(e, [v('X', 'M2-ENV-TOK')]), globals([v('X', 'M2-GLB-TOK')]), coll(c, { variables: [v('X', 'M2-COL-TOK')] })]);
      await push(bob, [env(e, [v('X', '')]), globals([v('X', '')]), coll(c, { variables: [v('X', '')] })]);
      expect(await hits('M2-')).toBe(3); // plain values are history until marked secret
      await push(carol, [env(e, [v('X', '', true)]), globals([v('X', '', true)]), coll(c, { variables: [v('X', '', true)] })]);
      expect(await hits('M2-')).toBe(0);
    });

    it('X=tok, delete X, re-add X as secret (same author, coalesced too): tok is purged', async () => {
      const e = randomUUID();
      await push(alice, [env(e, [v('X', 'M2-DEL-TOK'), v('k', '1')])]);
      await push(bob, [env(e, [v('k', '1')])]);
      await push(bob, [env(e, [v('k', '2')])]); // coalesced into bob's entry
      await push(carol, [env(e, [v('k', '2')], 'renamed')]);
      expect(await hits('M2-DEL-TOK')).toBe(1);
      await push(alice, [env(e, [v('k', '2'), v('X', '', true)], 'renamed')]);
      expect(await hits('M2-DEL-TOK')).toBe(0);
      // a brand-new secret on a row whose history holds no plaintext for it purges nothing
      const e2 = randomUUID();
      await push(alice, [env(e2, [v('plain', 'p1')])]);
      await push(bob, [env(e2, [v('plain', 'p2')])]);
      await push(carol, [env(e2, [v('plain', 'p2'), v('NEW', '', true)])]);
      const kept = await entries(e2);
      expect(kept[1]!.omitted).not.toContain('variables');
      expect(JSON.stringify(kept[1]!.before)).toContain('p1');
    });

    it('S9: renaming a plain variable to a new key marked secret leaves no old plaintext', async () => {
      const e = randomUUID();
      await push(alice, [env(e, [v('OLD', 'S9-PLAIN-TOK')])]);
      await push(bob, [env(e, [v('OLD', 'S9-PLAIN-TOK'), v('h', '1')])]);
      expect(await hits('S9-PLAIN-TOK')).toBe(1);
      await push(carol, [env(e, [v('NEW', '', true), v('h', '1')])]);
      expect(await hits('S9-PLAIN-TOK')).toBe(0);
    });
  });

  // ───────────────── retention and pruning ─────────────────

  describe('retention', () => {
    const seed = async (ws: string, rowId: string, ageDays: number[]) => {
      let rev = 1n;
      await prisma.changeLog.createMany({
        data: ageDays.map((d) => ({ workspaceId: ws, table: 'request', rowId, revision: rev++, op: 'update', actorId: alice.id, at: new Date(Date.now() - d * DAY), fields: ['name'], before: { name: `d${d}` }, omitted: [] })),
      });
    };
    const ages = [1, 6, 8, 29, 31, 89, 91];

    it.each([
      ['FREE', null, 7, 2],
      ['PRO', PlanTier.PRO, 30, 4],
      ['BUSINESS', PlanTier.BUSINESS, 90, 6],
    ] as const)('%s keeps %s… days (from the plan, via EntitlementService)', async (_name, tier, days, visible) => {
      const ws = await personalWs(alice.id);
      if (tier) await prisma.subscription.create({ data: { userId: alice.id, plan: tier, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `s_${randomUUID()}` } });
      const rowId = randomUUID();
      await seed(ws.id, rowId, ages);
      const page = await ctl.historyList(alice, ws.id, 'request', rowId);
      expect(page.retentionDays).toBe(days);
      expect(page.retentionDays).toBe(PLANS[_name].changeHistoryDays);
      expect(page.entries).toHaveLength(visible);
      // the read also pruned what fell out of the window
      expect(await prisma.changeLog.count({ where: { rowId } })).toBe(visible);
    });

    it('grace keeps the paid window; after grace the Free window applies and older entries are pruned', async () => {
      const ws = await personalWs(alice.id);
      const sub = await prisma.subscription.create({
        data: { userId: alice.id, plan: PlanTier.PRO, status: SubscriptionStatus.PAST_DUE, graceUntil: new Date(Date.now() + DAY), billingCustomerId: 'c', everPaidAt: new Date(Date.now() - 50 * DAY) } as never,
      });
      const rowId = randomUUID();
      await seed(ws.id, rowId, ages);
      expect((await ctl.historyList(alice, ws.id, 'request', rowId)).retentionDays).toBe(30);
      expect(await prisma.changeLog.count({ where: { rowId } })).toBe(4);
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) } });
      const page = await ctl.historyList(alice, ws.id, 'request', rowId);
      expect(page.retentionDays).toBe(PLANS.FREE.changeHistoryDays);
      expect(await prisma.changeLog.count({ where: { rowId } })).toBe(2);
    });

    it('pruning deletes at most 500 rows per call (push and read)', async () => {
      const rowId = randomUUID();
      const n = PRUNE_BATCH * 2 + 100;
      await prisma.changeLog.createMany({
        data: Array.from({ length: n }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId, revision: BigInt(i + 1), op: 'update', actorId: alice.id, at: new Date(Date.now() - 400 * DAY), fields: [], omitted: [] })),
      });
      await push(alice, [req(randomUUID(), {})]);
      expect(await prisma.changeLog.count({ where: { rowId } })).toBe(n - PRUNE_BATCH);
      await ctl.historyList(alice, wsId, 'request', rowId);
      expect(await prisma.changeLog.count({ where: { rowId } })).toBe(n - 2 * PRUNE_BATCH);
    });

    it('no day constant in the history code: retention is read from EntitlementService', () => {
      for (const f of ['change-log.ts', 'change-history.service.ts']) {
        const src = fs.readFileSync(path.resolve(__dirname, '../src/sync', f), 'utf8');
        expect(src).not.toMatch(/\b(7|30|90)\s*\*\s*(DAY|86_?400_?000)/);
        expect(src).not.toMatch(/changeHistoryDays\s*[:=]\s*\d/);
      }
    });
  });

  // ───────────────── F4-02 API ─────────────────

  describe('history API', () => {
    it('list: newest first, 50 per page, revision cursor stable under concurrent pushes, no values, names (and "Deleted user")', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'v0' })]);
      // alternate authors so nothing coalesces: 119 more entries
      for (let i = 1; i < 120; i++) await push(i % 2 ? bob : carol, [req(id, { url: `v${i}` })]);
      const p1 = await ctl.historyList(viewer, wsId, 'request', id);
      expect(p1.entries).toHaveLength(50);
      expect(p1.entries[0]!.revision).toBe('120');
      expect(p1.entries[0]).not.toHaveProperty('before');
      expect(p1.entries[0]!.actor).toEqual({ id: bob.id, name: 'Bob' });
      expect(p1.lastEditedBy).toEqual({ id: bob.id, name: 'Bob' });
      expect(p1.lastEditedAt).toEqual(expect.any(String));
      expect(p1.accountKind).toBe('team');

      // concurrent pushes between pages do not shift the next page
      await push(alice, [req(id, { url: 'new-1' })]);
      await push(bob, [req(id, { url: 'new-2' })]);
      const p2 = await ctl.historyList(viewer, wsId, 'request', id, p1.nextCursor!);
      expect(p2.entries[0]!.revision).toBe('70');
      const p3 = await ctl.historyList(viewer, wsId, 'request', id, p2.nextCursor!);
      expect(p3.entries).toHaveLength(20);
      expect(p3.entries.at(-1)).toMatchObject({ revision: '1', op: 'create' });
      expect(p3.nextCursor).toBeNull();
    });

    it('permissions: viewer lists and reads an entry; non-member 404; another workspace\'s row shows nothing', async () => {
      const id = randomUUID();
      await push(alice, [req(id, {})]);
      expect((await ctl.historyList(viewer, wsId, 'request', id)).entries).toHaveLength(1);
      expect((await ctl.historyEntry(viewer, wsId, 'request', id, '1')).entry.op).toBe('create');
      expect(await errOf(ctl.historyList(outsider, wsId, 'request', id))).toMatchObject({ status: 404 });
      expect(await errOf(ctl.historyEntry(outsider, wsId, 'request', id, '1'))).toMatchObject({ status: 404 });
      const mine = await personalWs(outsider.id);
      const other = await ctl.historyList(outsider, mine.id, 'request', id);
      expect(other).toMatchObject({ entries: [], lastEditedBy: null });
      expect(await errOf(ctl.historyEntry(outsider, mine.id, 'request', id, '1'))).toMatchObject({ code: 'HISTORY_NOT_FOUND', status: 404 });
      // `history` has no change log: rejected by the input schema (a 400 through the global filter)
      await expect(ctl.historyList(viewer, wsId, 'history', id)).rejects.toThrow(/Invalid enum value/);
    });

    it('entry detail: before/after of the entry fields; create/delete carry all content; 20 KB preview unless full', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { url: 'u1' })]);
      await push(bob, [req(id, { url: 'u2', body: { raw: 'y'.repeat(30 * 1024) } })]);
      await push(carol, [req(id, { url: 'u3', body: { raw: 'y'.repeat(30 * 1024) } })]);
      await push(carol, [{ op: 'delete', table: 'request', rowId: id }]);
      const [create, bobs, carols, del] = await entries(id);

      const d1 = await ctl.historyEntry(viewer, wsId, 'request', id, bobs!.revision.toString());
      expect(d1.entry.actor).toEqual({ id: bob.id, name: 'Bob' });
      expect(d1.before).toEqual({ url: 'u1', body: {} });
      expect(d1.after!.url).toBe('u2');
      expect(d1.truncated).toEqual(['after.body']);
      expect(typeof d1.after!.body).toBe('string');
      expect(Buffer.byteLength(d1.after!.body as string)).toBeLessThanOrEqual(HISTORY_FIELD_PREVIEW_BYTES);
      const full = await ctl.historyEntry(viewer, wsId, 'request', id, bobs!.revision.toString(), '1');
      expect(full.truncated).toEqual([]);
      expect(full.after!.body).toEqual({ raw: 'y'.repeat(30 * 1024) });

      const d2 = await ctl.historyEntry(viewer, wsId, 'request', id, carols!.revision.toString());
      expect(d2.before).toEqual({ url: 'u2' });
      expect(d2.after).toEqual({ url: 'u3' });

      const dc = await ctl.historyEntry(viewer, wsId, 'request', id, create!.revision.toString());
      expect(dc.before).toBeNull();
      expect(dc.after).toMatchObject({ url: 'u1', name: 'R', method: 'GET' });
      const dd = await ctl.historyEntry(viewer, wsId, 'request', id, del!.revision.toString());
      expect(dd.after).toBeNull();
      expect(dd.before).toMatchObject({ url: 'u3' });
    });

    it('pull carries updatedBy/updatedAt (no extra request); rows from before F4 have updatedBy null', async () => {
      const id = randomUUID();
      await push(bob, [req(id, {})]);
      const old = randomUUID();
      await prisma.apiRequest.create({ data: { id: old, workspaceId: wsId, name: 'old', method: 'GET', url: '', revision: 0n } });
      const p = await ctl.pull(viewer, wsId, '0', 'collection,request,environment,globals,chain_board');
      expect(p.changes.find((c) => c.rowId === id)).toMatchObject({ updatedBy: { id: bob.id, name: 'Bob' }, updatedAt: expect.any(String) });
      const pAll = await ctl.pull(viewer, wsId, '-1');
      expect(pAll.changes.find((c) => c.rowId === old)).toMatchObject({ updatedBy: null });
    });
  });

  // ───────────────── F4-03 restore ─────────────────

  describe('restore', () => {
    it('reconstruction across 3 authors; restore makes an op=restore entry that can itself be undone; position unchanged', async () => {
      const id = randomUUID();
      const f1 = randomUUID();
      const f2 = randomUUID();
      await push(alice, [coll(f1, {}), coll(f2, {}), req(id, { collectionId: f1, name: 'A', url: 'ua', sortOrder: 1 })]);
      await push(bob, [req(id, { collectionId: f1, name: 'B', url: 'ua', sortOrder: 1 })]);
      await push(carol, [req(id, { collectionId: f1, name: 'B', url: 'uc', headers: [{ key: 'h', value: '1', enabled: true }], sortOrder: 1 })]);
      await push(alice, [req(id, { collectionId: f2, name: 'B', url: 'uc', headers: [{ key: 'h', value: '1', enabled: true }], sortOrder: 9 })]); // moved
      const [create, b] = await entries(id);

      // "Restore this version" at alice's create: name A, url ua, no headers; folder and position stay.
      await restore(bob, 'request', id, create!.revision);
      let row = await prisma.apiRequest.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ name: 'A', url: 'ua', headers: [], collectionId: f2, sortOrder: 9, updatedBy: bob.id });
      const last = (await entries(id)).at(-1)!;
      expect(last).toMatchObject({ op: 'restore', actorId: bob.id });
      expect(last.before).toMatchObject({ name: 'B', url: 'uc' });

      // undo the restore
      await restore(carol, 'request', id, last.revision - 1n);
      row = await prisma.apiRequest.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ name: 'B', url: 'uc', headers: [{ key: 'h', value: '1', enabled: true }] });

      // "Undo this change" on bob's rename
      await restore(alice, 'request', id, b!.revision - 1n);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).name).toBe('A');
    });

    it('a deleted row is undeleted by a restore; a full plan cap answers 402', async () => {
      const ws = await personalWs(alice.id);
      const id = randomUUID();
      await push(alice, [req(id, { name: 'gone' })], ws.id);
      await push(alice, [{ op: 'delete', table: 'request', rowId: id }], ws.id);
      const del = (await entries(id)).at(-1)!;
      await prisma.apiRequest.createMany({
        data: Array.from({ length: PLANS.FREE.requestsPerWorkspace }, () => ({ id: randomUUID(), workspaceId: ws.id, name: 'x', method: 'GET', url: '', revision: 0n })),
      });
      expect(await errOf(restore(alice, 'request', id, del.revision, ws.id))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
      await prisma.apiRequest.deleteMany({ where: { workspaceId: ws.id, name: 'x' } });
      await restore(alice, 'request', id, del.revision, ws.id);
      expect(await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'gone', deletedAt: null });
      expect((await entries(id)).at(-1)!.op).toBe('restore');
    });

    it('permissions: viewer 403, non-member 404, plan read-only 403', async () => {
      const id = randomUUID();
      await push(alice, [req(id, {})]);
      await push(bob, [req(id, { name: 'x' })]);
      expect(await errOf(restore(viewer, 'request', id, '1'))).toMatchObject({ status: 403 });
      expect(await errOf(restore(outsider, 'request', id, '1'))).toMatchObject({ status: 404 });
      expect(await cur()).toBe('2');

      // lapsed paid personal account: workspaces past the Free cap are read-only
      const lapsed = { plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY), billingCustomerId: 'c', everPaidAt: new Date(Date.now() - 50 * DAY) };
      const wss = [];
      for (let i = 0; i <= PLANS.FREE.workspaces; i++) wss.push(await personalWs(outsider.id, new Date(Date.now() - (10 - i) * DAY)));
      const ro = wss.at(-1)!;
      const rid = randomUUID();
      await push(outsider, [req(rid, {})], ro.id);
      await push(outsider, [req(rid, { name: 'n' })], ro.id);
      await prisma.subscription.create({ data: { userId: outsider.id, ...lapsed } as never });
      expect(await errOf(restore(outsider, 'request', rid, '1', ro.id))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
    });

    it('422: before the row was created, outside retention; 409 when the row moved past expectedRevision; 404 unknown row', async () => {
      const id = randomUUID();
      await push(alice, [req(id, {})]);
      await push(bob, [req(id, { name: 'b' })]);
      const [create, upd] = await entries(id);
      expect(await errOf(restore(alice, 'request', id, create!.revision - 1n))).toMatchObject({ code: 'HISTORY_UNAVAILABLE', status: 422 });
      expect(await errOf(restore(alice, 'request', id, upd!.revision, wsId, '1'))).toMatchObject({ code: 'HISTORY_STALE', status: 409 });
      await restore(alice, 'request', id, create!.revision, wsId, upd!.revision.toString());
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).name).toBe('R');
      expect(await errOf(restore(alice, 'request', randomUUID(), '1'))).toMatchObject({ code: 'HISTORY_NOT_FOUND', status: 404 });

      // entries older than the window (team Free: 7 days) cannot be reached
      await ageEntries(id, 8 * DAY);
      expect(await errOf(restore(alice, 'request', id, create!.revision))).toMatchObject({ code: 'HISTORY_UNAVAILABLE', status: 422 });
    });

    it('M1: a push that lands between the rebuild and the write makes the restore answer 409 (never overwrites it), many rounds', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { name: 'v0', url: 'u0' })]);
      const target = (await entries(id))[0]!.revision;
      const orig = sync.restoreRow.bind(sync);
      for (let round = 0; round < 10; round++) {
        await push(bob, [req(id, { name: `n${round}`, url: `u${round}` })]);
        const spy = vi.spyOn(sync, 'restoreRow').mockImplementation(async (...args) => {
          await push(carol, [req(id, { name: `n${round}`, url: `carol-${round}` })]); // teammate edit in the gap
          return orig(...args);
        });
        try {
          expect(await errOf(restore(alice, 'request', id, target))).toMatchObject({ code: 'REVISION_CONFLICT', status: 409 });
        } finally {
          spy.mockRestore();
        }
        expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).url).toBe(`carol-${round}`);
      }
      // expectedRevision is checked against the same captured base
      const row = await prisma.apiRequest.findUniqueOrThrow({ where: { id } });
      await restore(alice, 'request', id, target, wsId, row.revision.toString());
      expect(await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'v0', url: 'u0' });
    });

    it('M1: racing restore and push, 25 rounds: every outcome is a clean win or a 409, nothing half applied', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { name: 'v0', url: 'u0' })]);
      const target = (await entries(id))[0]!.revision;
      for (let round = 0; round < 25; round++) {
        await push(bob, [req(id, { name: `b${round}`, url: `ub${round}` })]);
        const before = await cur();
        const [r, p] = await Promise.all([
          errOf(restore(alice, 'request', id, target)),
          errOf(ctl.push(carol, { workspaceId: wsId, baseRevision: before, changes: [req(id, { name: `c${round}`, url: `uc${round}` })] } as SyncPushInput)),
        ]);
        for (const e of [r, p]) if (e) expect(e).toMatchObject({ code: 'REVISION_CONFLICT', status: 409 });
        const row = await prisma.apiRequest.findUniqueOrThrow({ where: { id } });
        const last = (await entries(id)).at(-1)!;
        // the row is exactly what its latest entry says was written
        if (last.op === 'restore') expect(row).toMatchObject({ name: 'v0', url: 'u0' });
        else expect(row.url).toMatch(/^u[bc]\d+$/);
        // a carol write that succeeded is either the final state or recorded in the restore's before
        if (!p && !r) expect(last.op === 'restore' ? (last.before as { url?: string }).url : row.url).toBe(`uc${round}`);
        if (!p && r) expect(row.url).toBe(`uc${round}`);
      }
    });

    it('conflict restore still works for old conflict_log rows and writes a history entry', async () => {
      const id = randomUUID();
      await push(alice, [req(id, { name: 'mine' })]);
      await push(bob, [req(id, { name: 'theirs' })]);
      const c = await prisma.conflictLog.create({ data: { workspaceId: wsId, table: 'request', rowId: id, previousState: { id, name: 'mine', method: 'GET', url: 'https://a.test' }, overwrittenBy: bob.id } });
      await ctl.restoreConflict(alice, c.id);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id } })).name).toBe('mine');
      expect((await entries(id)).at(-1)).toMatchObject({ op: 'restore', actorId: alice.id, before: { name: 'theirs' } });
      expect(await prisma.conflictLog.count()).toBe(1);
    });
  });

  // ───────────────── account deletion (F4-00 item 3) ─────────────────

  it('a user who overwrote a teammate\'s row (conflict_log and change_log rows) can delete their account; reads show "Deleted user"', async () => {
    const id = randomUUID();
    await push(alice, [req(id, {})]);
    await push(bob, [req(id, { name: 'bob was here' })]);
    await prisma.conflictLog.create({ data: { workspaceId: wsId, table: 'request', rowId: id, previousState: { id, name: 'R' }, overwrittenBy: bob.id } });

    await new UserService().deleteAccount(bob.id);
    expect(await prisma.user.findUnique({ where: { id: bob.id } })).toBeNull();
    expect(await prisma.conflictLog.count()).toBe(1);
    expect(await prisma.changeLog.count({ where: { actorId: bob.id } })).toBe(1);

    const page = await ctl.historyList(alice, wsId, 'request', id);
    expect(page.entries[0]!.actor).toEqual({ id: bob.id, name: 'Deleted user', deleted: true });
    expect(page.lastEditedBy).toEqual({ id: bob.id, name: 'Deleted user', deleted: true });
    const conflicts = await sync.listConflicts(wsId);
    expect(conflicts[0]!.author).toBeNull();
  });

  // ───────────────── migration ─────────────────

  it('migration SQL is expand-only and rerunnable (every statement applied a second time)', async () => {
    const dir = path.resolve(__dirname, '../../../packages/db/prisma/migrations/20261220100000_change_log_f4');
    const sql = fs.readFileSync(path.join(dir, 'migration.sql'), 'utf8');
    const stmts = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    expect(stmts.length).toBe(8);
    for (const s of stmts) {
      const body = s.replace(/ON (UPDATE|DELETE) CASCADE/gi, '');
      // the only drops allowed: the conflict_log FK and its NOT NULL
      if (/\bDROP\b/i.test(body)) expect(body).toMatch(/conflict_log.*(DROP CONSTRAINT IF EXISTS "conflict_log_overwritten_by_fkey"|DROP NOT NULL)/s);
      expect(body).not.toMatch(/\b(RENAME|UPDATE|DELETE|TRUNCATE|DROP TABLE|DROP COLUMN)\b/i);
    }
    const failed: string[] = [];
    for (const s of stmts) {
      try {
        await prisma.$executeRawUnsafe(s);
      } catch (e) {
        failed.push(`${s.slice(0, 80)} -> ${(e as Error).message.split('\n').pop()}`);
      }
    }
    expect(failed).toEqual([]);
    const fk = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM pg_constraint WHERE conname IN ('conflict_log_overwritten_by_fkey')`,
    );
    expect(Number(fk[0]!.n)).toBe(0);
  });
});
