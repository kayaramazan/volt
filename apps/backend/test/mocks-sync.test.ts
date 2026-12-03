// F3-03: mock definitions sync as the `mocks` field of the collection row,
// two clients against the throwaway database (docs/decisions/F3.md).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { MOCKS_MAX_PER_COLLECTION, MOCK_BODY_MAX_BYTES, type FetchedChange, type SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';
// Desktop modules that run on node:sqlite (no Electron): the client half of
// the one-off merge test.
import { CHAIN_BOARDS_DDL } from '../../desktop/electron/core/db/chain-boards';
import { WORKSPACE_GLOBALS_DDL } from '../../desktop/electron/core/db/globals';
import {
  applyMocksBackfill,
  planPulledMocks,
  pushableMocks,
  readMocksPending,
  seedMocksPending,
} from '../../desktop/electron/core/db/mocks-sync';
import { migrateWorkspaceRole } from '../../desktop/electron/core/db/readonly';
import type { LocalSqlDb } from '../../desktop/electron/core/db/variable-local';

async function expectAppError(p: Promise<unknown>, code: string, status: number) {
  let caught: unknown;
  try {
    await p;
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe(code);
  expect((caught as AppError).status).toBe(status);
}

const mock = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  pathPattern: `/${id}`,
  enabled: true,
  status: 200,
  headers: [] as Array<{ key: string; value: string }>,
  contentType: 'application/json',
  body: '{}',
  delayMs: 0,
  ...extra,
});

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => LocalSqlDb & { close(): void } }>('node:sqlite');

/** A desktop's local DB with one cloud workspace (enough for the mocks merge). */
function localDb(wsId: string) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, local_only INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0', dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'C',
      sort_order INTEGER NOT NULL DEFAULT 0, mocks TEXT NOT NULL DEFAULT '[]', dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER, updated_at INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
  `);
  db.exec(WORKSPACE_GLOBALS_DDL);
  db.exec(CHAIN_BOARDS_DDL);
  migrateWorkspaceRole(db);
  db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'WS')`).run(wsId);
  return db;
}

// DB-backed: only runs under `pnpm test:db` (throwaway container).
describe.skipIf(!dbTestsEnabled())('F3-03 mocks sync', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces);
  const ALL = 'collection,request,environment,globals,chain_board';

  let alice: RequestUser; // editor, client A
  let bob: RequestUser; // editor, client B
  let viewer: RequestUser;
  let wsId: string;
  let collId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const push = (user: RequestUser, base: string, changes: SyncPushInput['changes']) =>
    ctl.push(user, { workspaceId: wsId, baseRevision: base, changes } as SyncPushInput);
  const coll = (data: Record<string, unknown>, rowId = collId) => ({
    op: 'upsert' as const,
    table: 'collection' as const,
    rowId,
    data: { id: rowId, parentId: null, name: 'Users', description: '', sortOrder: 0, variables: [], ...data },
  });
  const upsertData = (changes: FetchedChange[], rowId = collId) => {
    const c = changes.find((x) => x.rowId === rowId && x.op === 'upsert');
    return c && c.op === 'upsert' ? c.data : undefined;
  };
  const rev = async () =>
    (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
  const stored = async () => (await prisma.collection.findUniqueOrThrow({ where: { id: collId } })).mocks;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    alice = await mkUser('a@volt.test', 'Alice');
    bob = await mkUser('b@volt.test', 'Bob');
    viewer = await mkUser('v@volt.test', 'Viewer');
    const team = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: alice.id,
        members: {
          create: [
            { userId: alice.id, role: TeamRole.OWNER },
            { userId: bob.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
    collId = randomUUID();
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('A defines mocks, B pulls them; B toggles a route, A receives it; a removed mock reaches A too', async () => {
    await push(alice, '0', [coll({ mocks: [mock('list'), mock('get', { status: 404, delayMs: 20 })] })]);

    const p1 = await ctl.pull(bob, wsId, '0', ALL);
    expect(upsertData(p1.changes)?.mocks).toEqual([mock('list'), mock('get', { status: 404, delayMs: 20 })]);

    // B disables "list" (per-route enabled is part of the definition).
    await push(bob, p1.currentRevision, [coll({ mocks: [mock('list', { enabled: false }), mock('get', { status: 404, delayMs: 20 })] })]);
    const p2 = await ctl.pull(alice, wsId, '1', ALL);
    expect(upsertData(p2.changes)?.mocks).toEqual([mock('list', { enabled: false }), mock('get', { status: 404, delayMs: 20 })]);

    await push(alice, p2.currentRevision, [coll({ mocks: [mock('get', { status: 404, delayMs: 20 })] })]);
    const p3 = await ctl.pull(bob, wsId, p2.currentRevision, ALL);
    expect(upsertData(p3.changes)?.mocks).toEqual([mock('get', { status: 404, delayMs: 20 })]);
  });

  it('a push from an old desktop that omits `mocks` does not erase them; an overwrite keeps the old list in the change log', async () => {
    await push(alice, '0', [coll({ mocks: [mock('keep')] })]);
    await push(bob, '1', [coll({ name: 'Renamed' })]); // pre-F3 desktop: no mocks field
    expect(await stored()).toEqual([mock('keep')]);
    const row = await prisma.collection.findUniqueOrThrow({ where: { id: collId } });
    expect(row.name).toBe('Renamed');
    // A new collection created by an old desktop gets an empty list.
    const other = randomUUID();
    await push(bob, '2', [coll({}, other)]);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: other } })).mocks).toEqual([]);
    // Restore of the overwritten state brings the mocks back with it.
    await push(alice, '3', [coll({ mocks: [] })]);
    const entry = (await prisma.changeLog.findMany({ where: { rowId: collId }, orderBy: { revision: 'desc' } }))[0]!;
    expect(entry.fields).toContain('mocks');
    expect((entry.before as { mocks: unknown }).mocks).toEqual([mock('keep')]);
    await new ChangeHistoryService(sync).restore(alice.id, wsId, 'collection', collId, (entry.revision - 1n).toString());
    expect(await stored()).toEqual([mock('keep')]);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: collId } })).name).toBe('Renamed');
    expect(await prisma.conflictLog.count()).toBe(0);
  });

  it('viewer push changing mocks → 403 TEAM_VIEWER_READ_ONLY, nothing written; the viewer still pulls them', async () => {
    await push(alice, '0', [coll({ mocks: [mock('a')] })]);
    await expectAppError(push(viewer, '1', [coll({ mocks: [mock('a', { enabled: false })] })]), 'TEAM_VIEWER_READ_ONLY', 403);
    expect(await stored()).toEqual([mock('a')]);
    expect(await rev()).toBe('1');
    const p = await ctl.pull(viewer, wsId, '0', ALL);
    expect(upsertData(p.changes)?.mocks).toEqual([mock('a')]);
  });

  it('over-cap or invalid mocks → 400 VALIDATION_ERROR and the whole batch is rejected', async () => {
    const tooMany = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    const bigBody = [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES + 1) })];
    const bigTotal = Array.from({ length: 5 }, (_, i) => mock(`t${i}`, { body: 'y'.repeat(MOCK_BODY_MAX_BYTES - 10) }));
    const invalid = [{ id: 'x', status: 9999 }];
    for (const bad of [tooMany, bigBody, bigTotal, invalid]) {
      // The desktop never queues these (pushableMocks is null): checked here too.
      expect(pushableMocks(JSON.stringify(bad))).toBeNull();
      await expectAppError(push(alice, '0', [coll({ name: 'ok' }, randomUUID()), coll({ mocks: bad })]), 'VALIDATION_ERROR', 400);
    }
    expect(await prisma.collection.count({ where: { workspaceId: wsId } })).toBe(0);
    expect(await rev()).toBe('0');
    // Exactly at the cap is fine.
    const atCap = Array.from({ length: MOCKS_MAX_PER_COLLECTION }, (_, i) => mock(`m${i}`));
    await push(alice, '0', [coll({ mocks: atCap })]);
    expect(await stored()).toHaveLength(MOCKS_MAX_PER_COLLECTION);
  });

  it('a pull without `tables` (pre-F3 desktop) gets exactly the pre-F3 collection payload, without `mocks`', async () => {
    await push(alice, '0', [coll({ mocks: [mock('a')] })]);
    const legacy = await ctl.pull(bob, wsId, '0');
    expect(Object.keys(upsertData(legacy.changes)!).sort()).toEqual(
      ['auth', 'description', 'headers', 'id', 'name', 'parentId', 'sortOrder', 'variables'].sort(),
    );
    const modern = await ctl.pull(bob, wsId, '0', 'collection');
    expect(upsertData(modern.changes)?.mocks).toEqual([mock('a')]);
  });

  it('one-off merge: two teammates with different local mocks for the same collection end with the union on both', async () => {
    // The collection synced before F3: the server has no mocks for it.
    await push(alice, '0', [coll({})]);
    const dbA = localDb(wsId);
    const dbB = localDb(wsId);
    const addLocal = (db: LocalSqlDb, mocks: unknown[]) =>
      db.prepare(`INSERT INTO collections (id, workspace_id, mocks, remote_revision) VALUES (?, ?, ?, '1')`).run(
        collId,
        wsId,
        JSON.stringify(mocks),
      );
    addLocal(dbA, [mock('shared', { body: 'A' }), mock('onlyA')]);
    addLocal(dbB, [mock('shared', { body: 'B' }), mock('onlyB')]);
    const localMocks = (db: LocalSqlDb) =>
      JSON.parse((db.prepare(`SELECT mocks FROM collections WHERE id = ?`).all(collId)[0] as { mocks: string }).mocks) as Array<{ id: string; body: string }>;
    const dirty = (db: LocalSqlDb) => (db.prepare(`SELECT dirty FROM collections WHERE id = ?`).all(collId)[0] as { dirty: number }).dirty;
    const backfill = async (db: LocalSqlDb, user: RequestUser) => {
      seedMocksPending(db, wsId);
      const p = await ctl.pull(user, wsId, '0', 'collection');
      applyMocksBackfill(db, wsId, p.changes as never);
      return p.currentRevision;
    };
    const pushLocal = async (db: LocalSqlDb, user: RequestUser, base: string) => {
      const mocks = pushableMocks(JSON.stringify(localMocks(db)));
      const res = await push(user, base, [coll({ mocks })]);
      db.prepare(`UPDATE collections SET dirty = 0 WHERE id = ?`).run(collId);
      db.prepare(`DELETE FROM app_state WHERE key = 'mocks.pending'`).run(); // the ack
      return res.newRevision;
    };

    // A merges first (server empty) and pushes its list.
    const r1 = await backfill(dbA, alice);
    expect(dirty(dbA)).toBe(1);
    const r2 = await pushLocal(dbA, alice, r1);
    // B merges: incoming (A's) wins on "shared", B's own "onlyB" is added.
    await backfill(dbB, bob);
    expect(localMocks(dbB).map((m) => m.id)).toEqual(['shared', 'onlyA', 'onlyB']);
    expect(localMocks(dbB)[0]!.body).toBe('A');
    expect(dirty(dbB)).toBe(1);
    await pushLocal(dbB, bob, r2);
    expect(((await stored()) as Array<{ id: string }>).map((m) => m.id)).toEqual(['shared', 'onlyA', 'onlyB']);
    // No conflict was recorded for the merge beyond the usual server audit of overwrites.
    expect(readMocksPending(dbA)).toEqual({});
    expect(readMocksPending(dbB)).toEqual({});
    dbA.close();
    dbB.close();
  });

  // ── Functional-test additions (adversarial) ────────────────────────────

  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  /** A list whose JSON is exactly `target` bytes (+delta), bodies <= 128 KB each. */
  const listOfBytes = (target: number) => {
    const full = (i: number) => mock(`f${i}`, { body: 'x'.repeat(MOCK_BODY_MAX_BYTES) });
    const list = [full(0), full(1), full(2), mock('tail', { body: '' })];
    const base = bytes(list);
    const fill = target - base;
    expect(fill).toBeGreaterThan(0);
    expect(fill).toBeLessThanOrEqual(MOCK_BODY_MAX_BYTES);
    list[3] = mock('tail', { body: 'z'.repeat(fill) });
    expect(bytes(list)).toBe(target);
    return list;
  };

  it('running state, port and autostart never reach Postgres or a pull, even when a client smuggles them in', async () => {
    await push(alice, '0', [
      coll({
        mocks: [mock('a', { running: true, port: 4321, autostart: true, serverRunning: true })],
        running: true,
        port: 4321,
        autostart: true,
        'mock.port': '4321',
      }),
    ]);
    const row = await prisma.collection.findUniqueOrThrow({ where: { id: collId } });
    const dump = JSON.stringify(row, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    expect(dump).not.toMatch(/running|autostart|4321|"port"|serverRunning/i);
    expect(row.mocks).toEqual([mock('a')]); // unknown keys stripped, defined fields intact
    const p = await ctl.pull(bob, wsId, '0', ALL);
    expect(JSON.stringify(p)).not.toMatch(/running|autostart|4321|"port"|serverRunning/i);
    // The whole database holds none of it (collection row, conflict log, audit rows).
    const raw = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*)::bigint AS n FROM collections c WHERE to_jsonb(c)::text ~* '(autostart|4321|serverRunning)'`,
    );
    expect(Number(raw[0]!.n)).toBe(0);
  });

  it('cap boundaries are exact: 100 mocks / 128 KB body (ASCII and multi-byte) / 512 KB total accepted, one more rejected with a 400 and nothing written', async () => {
    const exactBody = [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES) })];
    const overBody = [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES + 1) })];
    const exactMulti = [mock('b', { body: 'é'.repeat(MOCK_BODY_MAX_BYTES / 2) })]; // 131072 bytes
    const overMulti = [mock('b', { body: 'é'.repeat(MOCK_BODY_MAX_BYTES / 2 + 1) })]; // 131074 bytes
    const exactTotal = listOfBytes(512 * 1024);
    const overTotal = listOfBytes(512 * 1024 + 1);
    const exactCount = Array.from({ length: MOCKS_MAX_PER_COLLECTION }, (_, i) => mock(`m${i}`));
    const overCount = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    const cases: Array<[string, unknown[], boolean]> = [
      ['count 100', exactCount, true],
      ['count 101', overCount, false],
      ['body 128 KB', exactBody, true],
      ['body 128 KB + 1', overBody, false],
      ['body 128 KB multibyte', exactMulti, true],
      ['body 128 KB + 2 multibyte', overMulti, false],
      ['total 512 KB', exactTotal, true],
      ['total 512 KB + 1', overTotal, false],
    ];
    for (const [label, mocks, ok] of cases) {
      // Main-side check (what the desktop applies before queuing) and server agree.
      expect(pushableMocks(JSON.stringify(mocks)) !== null, `desktop: ${label}`).toBe(ok);
      const id = randomUUID();
      const before = await rev();
      if (ok) {
        await push(alice, before, [coll({ mocks }, id)]);
        expect(await prisma.collection.findUniqueOrThrow({ where: { id } }).then((r) => (r.mocks as unknown[]).length)).toBe(mocks.length);
      } else {
        await expectAppError(push(alice, before, [coll({ mocks }, id)]), 'VALIDATION_ERROR', 400);
        expect(await prisma.collection.count({ where: { id } }), `nothing written: ${label}`).toBe(0);
        expect(await rev()).toBe(before);
      }
    }
  });

  it('a deleted mock does not come back on a later pull (full pull, incremental pull, and a second client)', async () => {
    await push(alice, '0', [coll({ mocks: [mock('keep'), mock('gone')] })]);
    const first = await ctl.pull(bob, wsId, '0', ALL);
    await push(alice, first.currentRevision, [coll({ mocks: [mock('keep')] })]);
    const full = await ctl.pull(bob, wsId, '0', ALL);
    expect((upsertData(full.changes)?.mocks as Array<{ id: string }>).map((m) => m.id)).toEqual(['keep']);
    const inc = await ctl.pull(bob, wsId, first.currentRevision, ALL);
    expect((upsertData(inc.changes)?.mocks as Array<{ id: string }>).map((m) => m.id)).toEqual(['keep']);
    // A pull from the current revision carries nothing: the removed mock cannot reappear.
    const none = await ctl.pull(bob, wsId, inc.currentRevision, ALL);
    expect(none.changes).toEqual([]);
    // An unrelated edit of the folder (e.g. a rename by an old desktop) keeps the list as is.
    await push(bob, inc.currentRevision, [coll({ name: 'Renamed' })]);
    expect((await stored()) as Array<{ id: string }>).toEqual([mock('keep')]);
  });

  it('regression: name, description, variables, folder auth and headers sync exactly as before, next to mocks', async () => {
    const extra = {
      name: 'Billing',
      description: '# Docs\n\nSome text',
      sortOrder: 4,
      variables: [{ key: 'host', value: 'h', enabled: true }, { key: 'tok', value: 's3cret', secret: true }],
      auth: { type: 'bearer', token: '{{tok}}' },
      headers: [{ key: 'X-A', value: '1', enabled: true }],
    };
    await push(alice, '0', [coll({ ...extra, mocks: [mock('m')] })]);
    const p = await ctl.pull(bob, wsId, '0', ALL);
    const d = upsertData(p.changes)!;
    expect(d).toMatchObject({ name: 'Billing', description: '# Docs\n\nSome text', sortOrder: 4, auth: { type: 'bearer', token: '{{tok}}' }, headers: [{ key: 'X-A', value: '1', enabled: true }] });
    expect((d.variables as Array<{ key: string; value: string }>).find((v) => v.key === 'tok')?.value).toBe(''); // secret scrubbed as before
    expect(d.mocks).toEqual([mock('m')]);
    // A push that changes only the mocks leaves every other column alone.
    await push(bob, p.currentRevision, [coll({ ...extra, mocks: [] })]);
    const row = await prisma.collection.findUniqueOrThrow({ where: { id: collId } });
    expect(row.description).toBe('# Docs\n\nSome text');
    expect(row.mocks).toEqual([]);
  });

  it('a row at the mocks cap (512 KB) plus a 200 K description is accepted; one old-desktop push of that row keeps the mocks', async () => {
    const mocks = listOfBytes(512 * 1024);
    const description = 'd'.repeat(200_000);
    await push(alice, '0', [coll({ mocks, description })]);
    const row = await prisma.collection.findUniqueOrThrow({ where: { id: collId } });
    expect(row.description).toHaveLength(200_000);
    expect(bytes(row.mocks)).toBe(512 * 1024);
    await push(bob, '1', [coll({ description: description + 'e' })]); // pre-F3 desktop (no mocks)
    expect(bytes(await stored())).toBe(512 * 1024);
  });

  it('two desktops after the merge (real client functions, real server): A adds, B receives; B edits and toggles, A receives; B deletes one, it stays gone on A; the viewer receives but never pushes', async () => {
    await push(alice, '0', [coll({})]); // the collection exists on both, no pending merge any more
    const dbA = localDb(wsId);
    const dbB = localDb(wsId);
    const dbV = localDb(wsId);
    dbV.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(wsId);
    for (const d of [dbA, dbB, dbV]) {
      d.prepare(`INSERT INTO collections (id, workspace_id, mocks, remote_revision) VALUES (?, ?, '[]', '1')`).run(collId, wsId);
    }
    const local = (db: LocalSqlDb) => JSON.parse((db.prepare(`SELECT mocks FROM collections WHERE id = ?`).all(collId)[0] as { mocks: string }).mocks) as Array<{ id: string; enabled: boolean; status: number }>;
    const edit = (db: LocalSqlDb, mocks: unknown[]) =>
      db.prepare(`UPDATE collections SET mocks = ?, dirty = 1 WHERE id = ?`).run(JSON.stringify(mocks), collId);
    const send = async (db: LocalSqlDb, user: RequestUser, base: string) => {
      const mocks = pushableMocks((db.prepare(`SELECT mocks FROM collections WHERE id = ?`).all(collId)[0] as { mocks: string }).mocks);
      const res = await push(user, base, [coll({ mocks })]);
      db.prepare(`UPDATE collections SET dirty = 0 WHERE id = ?`).run(collId);
      return res.newRevision;
    };
    const receive = async (db: LocalSqlDb, user: RequestUser, since: string) => {
      const p = await ctl.pull(user, wsId, since, ALL);
      const incoming = upsertData(p.changes)?.mocks;
      if (incoming !== undefined) {
        const r = db.prepare(`SELECT mocks, dirty, updated_at FROM collections WHERE id = ?`).all(collId)[0] as { mocks: string; dirty: number; updated_at: number };
        const plan = planPulledMocks({ id: collId, mocks: r.mocks, dirty: r.dirty, updatedAt: r.updated_at }, incoming, {}, 99);
        db.prepare(`UPDATE collections SET mocks = ?, dirty = 0 WHERE id = ?`).run(plan.mocks, collId);
      }
      return p.currentRevision;
    };
    edit(dbA, [mock('list'), mock('get')]);
    let rev1 = await send(dbA, alice, '1');
    await receive(dbB, bob, '1');
    await receive(dbV, viewer, '1');
    expect(local(dbB).map((m) => m.id)).toEqual(['list', 'get']);
    // B edits a status and toggles `enabled`.
    edit(dbB, local(dbB).map((m) => (m.id === 'list' ? { ...m, status: 503, enabled: false } : m)));
    rev1 = await send(dbB, bob, rev1);
    await receive(dbA, alice, '1');
    expect(local(dbA).find((m) => m.id === 'list')).toMatchObject({ status: 503, enabled: false });
    // B deletes "get": gone on A and on the viewer, and a later full pull cannot bring it back.
    edit(dbB, local(dbB).filter((m) => m.id !== 'get'));
    rev1 = await send(dbB, bob, rev1);
    await receive(dbA, alice, '1');
    await receive(dbV, viewer, '1');
    expect(local(dbA).map((m) => m.id)).toEqual(['list']);
    expect(local(dbV).map((m) => m.id)).toEqual(['list']);
    await receive(dbA, alice, '0');
    expect(local(dbA).map((m) => m.id)).toEqual(['list']);
    // The viewer's local edit is refused by the read-only trigger (and the server refuses a push anyway).
    expect(() => dbV.prepare(`UPDATE collections SET mocks = '[]', dirty = 1 WHERE id = ?`).run(collId)).toThrow();
    await expectAppError(push(viewer, rev1, [coll({ mocks: [] })]), 'TEAM_VIEWER_READ_ONLY', 403);
    expect(((await stored()) as Array<{ id: string }>).map((m) => m.id)).toEqual(['list']);
    dbA.close();
    dbB.close();
    dbV.close();
  });

  it('a viewer cannot delete a collection that carries mocks either, and the mocks survive', async () => {
    await push(alice, '0', [coll({ mocks: [mock('a')] })]);
    await expectAppError(
      push(viewer, '1', [{ op: 'delete', table: 'collection', rowId: collId } as never]),
      'TEAM_VIEWER_READ_ONLY',
      403,
    );
    expect(await stored()).toEqual([mock('a')]);
  });

  it('syncVersion is 3 on a pull that names tables; a tables-less pull omits mocks even for a viewer', async () => {
    await push(alice, '0', [coll({ mocks: [mock('a')] })]);
    const withTables = await ctl.pull(viewer, wsId, '0', ALL);
    expect(withTables.syncVersion).toBe(3);
    const legacy = await ctl.pull(viewer, wsId, '0');
    expect(JSON.stringify(legacy.changes)).not.toContain('"mocks"');
  });
});
