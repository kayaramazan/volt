// F3-03: the one-off mocks merge, caps and the mock route table on a real
// SQLite (node:sqlite; better-sqlite3 is built for Electron's ABI). Same
// tables, triggers and SQL as the app.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CollectionMocks,
  MOCKS_MAX_PER_COLLECTION,
  MOCKS_TOO_LARGE,
  MOCK_BODY_MAX_BYTES,
  mocksCapError,
} from '@volt/shared';

import {
  MOCKS_PENDING_KEY,
  ackMocksPending,
  applyMocksBackfill,
  unionLocalWins,
  countDeviceOnlyMocks,
  assertMocksEdit,
  invalidateMockRoutes,
  mockRoutesVersion,
  listEnabledMocks,
  planPulledMocks,
  pushableMocks,
  readMocksPending,
  seedMocksPending,
  unionMocks,
  writeMocksPending,
  type MocksPending,
} from './mocks-sync';
import { CHAIN_BOARDS_DDL } from './chain-boards';
import { WORKSPACE_GLOBALS_DDL } from './globals';
import { READ_ONLY_ERROR, migrateWorkspaceRole } from './readonly';
import type { LocalSqlDb } from './variable-local';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface Db extends LocalSqlDb {
  close(): void;
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

const A = '11111111-1111-4111-8111-111111111111'; // cloud, editor
const B = '22222222-2222-4222-8222-222222222222'; // cloud, editor (second workspace)
const V = '33333333-3333-4333-8333-333333333333'; // cloud, viewer
const L = '44444444-4444-4444-8444-444444444444'; // local-only

const mock = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  pathPattern: `/${id}`,
  enabled: true,
  status: 200,
  headers: [],
  contentType: 'application/json',
  body: '{}',
  delayMs: 0,
  ...extra,
});

let db: Db;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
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
  db.prepare(`INSERT INTO workspaces (id, name, local_only) VALUES (?, 'A', 0), (?, 'B', 0), (?, 'V', 0), (?, 'L', 1)`).run(
    A,
    B,
    V,
    L,
  );
  db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(V);
});
afterEach(() => db.close());

function addCollection(id: string, ws: string, mocks: unknown[], extra: { dirty?: number; deleted?: number; updated?: number } = {}) {
  db.prepare(`INSERT INTO collections (id, workspace_id, mocks, dirty, deleted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    ws,
    JSON.stringify(mocks),
    extra.dirty ?? 0,
    extra.deleted ?? null,
    extra.updated ?? 1,
  );
}
const row = (id: string) =>
  db.prepare(`SELECT mocks, dirty, updated_at FROM collections WHERE id = ?`).all(id)[0] as {
    mocks: string;
    dirty: number;
    updated_at: number;
  };
const mocksOf = (id: string) => (JSON.parse(row(id).mocks) as Array<{ id: string }>).map((m) => m.id);
const upsert = (rowId: string, mocks: unknown[] | undefined) => ({
  op: 'upsert',
  table: 'collection',
  rowId,
  data: mocks === undefined ? { id: rowId } : { id: rowId, mocks },
});

describe('seedMocksPending (the mocks.sync.v1 pending list)', () => {
  it('lists cloud, non-viewer collections with local mocks, once; viewer, local-only, empty and deleted rows are excluded', () => {
    addCollection('a1', A, [mock('m1')]);
    addCollection('a2', A, []);
    addCollection('a3', A, [mock('m3')], { deleted: 5 });
    addCollection('v1', V, [mock('mv')]);
    addCollection('l1', L, [mock('ml')]);
    expect(seedMocksPending(db, A)).toBe(1);
    expect(seedMocksPending(db, V)).toBe(0);
    expect(seedMocksPending(db, L)).toBe(0);
    expect(readMocksPending(db)).toEqual({ a1: 0 });
    // Second run changes nothing.
    expect(seedMocksPending(db, A)).toBe(0);
    expect(readMocksPending(db)).toEqual({ a1: 0 });
  });

  it('the app_state key cannot be read as a legacy global (older builds and the CLI scan globals.*)', () => {
    addCollection('a1', A, [mock('m1')]);
    seedMocksPending(db, A);
    const keys = (db.prepare(`SELECT key FROM app_state`).all() as Array<{ key: string }>).map((r) => r.key);
    expect(keys).toEqual([MOCKS_PENDING_KEY]);
    expect(db.prepare(`SELECT key FROM app_state WHERE key LIKE 'globals.%'`).all()).toEqual([]);
    expect(db.prepare(`SELECT key FROM app_state WHERE key LIKE 'mock.%'`).all()).toEqual([]); // mock.port / mock.autostart untouched
  });

  it('an id leaves pending only through ack (or the empty list deletes the key)', () => {
    writeMocksPending(db, { a: 0, b: 7 });
    expect(ackMocksPending(db, ['zzz'])).toBe(false);
    expect(ackMocksPending(db, ['a'])).toBe(true);
    expect(readMocksPending(db)).toEqual({ b: 7 });
    ackMocksPending(db, ['b']);
    expect(db.prepare(`SELECT key FROM app_state`).all()).toEqual([]);
  });
});

describe('unionMocks', () => {
  it('unions by id, incoming wins on the same id, local-only mocks are appended', () => {
    const local = [mock('x', { body: 'mine' }), mock('y')];
    const incoming = [mock('x', { body: 'theirs' }), mock('z')];
    const { merged, added } = unionMocks(local, incoming);
    expect(merged).toEqual([mock('x', { body: 'theirs' }), mock('z'), mock('y')]);
    expect(added).toBe(true);
    expect(unionMocks([mock('z')], incoming).added).toBe(false);
  });
});

describe('planPulledMocks (every pulled collection upsert)', () => {
  const existing = (mocks: unknown[], dirty = 0, updatedAt = 1) => ({ id: 'c', mocks: JSON.stringify(mocks), dirty, updatedAt });

  it('a pull with mocks applies them; a pull without the field keeps the local list', () => {
    expect(planPulledMocks(existing([mock('a')]), [mock('b')], null, 10)).toMatchObject({
      mocks: JSON.stringify([mock('b')]),
      dirty: false,
    });
    expect(planPulledMocks(existing([mock('a')]), undefined, null, 10)).toMatchObject({
      mocks: JSON.stringify([mock('a')]),
      dirty: false,
      pendingChanged: false,
    });
  });

  it('pending: union (incoming wins), dirty only when the union added something, no conflict on our own re-merge', () => {
    const pending: MocksPending = { c: 0 };
    const p1 = planPulledMocks(existing([mock('x', { body: 'mine' }), mock('y')]), [mock('x', { body: 'theirs' })], pending, 10);
    expect(JSON.parse(p1.mocks)).toEqual([mock('x', { body: 'theirs' }), mock('y')]);
    expect(p1).toMatchObject({ dirty: true, mergeOnlyDirty: false, pendingChanged: true });
    expect(pending).toEqual({ c: 10 });

    // 409 race: a teammate pushed again before our merge was acked. The row's
    // only unpushed change is our merge -> merge again, no conflict.
    const p2 = planPulledMocks(existing(JSON.parse(p1.mocks), 1, 10), [mock('x'), mock('w')], pending, 20);
    expect(p2.mergeOnlyDirty).toBe(true);
    expect(p2.dirty).toBe(true);
    expect((JSON.parse(p2.mocks) as Array<{ id: string }>).map((m) => m.id)).toEqual(['x', 'w', 'y']);
    expect(pending).toEqual({ c: 20 });

    // The union adds nothing: the id leaves pending, row stays clean.
    const p3 = planPulledMocks(existing([mock('x')]), [mock('x'), mock('w')], pending, 30);
    expect(p3).toMatchObject({ dirty: false, pendingChanged: true });
    expect(pending).toEqual({});
  });

  it('a row dirty with the user’s own edits is not merge-only (the usual conflict applies)', () => {
    const pending: MocksPending = { c: 0 };
    expect(planPulledMocks(existing([mock('y')], 1, 5), [mock('x')], pending, 10).mergeOnlyDirty).toBe(false);
  });

  it('a local list over the caps stays on this device (never overwritten by a pull)', () => {
    const big = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    const pending: MocksPending = { c: 0 };
    const p = planPulledMocks(existing(big), [mock('x')], pending, 10);
    expect(p.mocks).toBe(JSON.stringify(big));
    expect(p.dirty).toBe(false);
    expect(pending).toEqual({});
  });
});

describe('applyMocksBackfill (first v3 pull of a workspace)', () => {
  it('unions pending rows (dirty only when added), takes the server list elsewhere, records no conflict, second run changes nothing', () => {
    addCollection('p1', A, [mock('mine'), mock('both', { body: 'local' })]);
    addCollection('p2', A, [mock('same')]);
    addCollection('n1', A, []);
    seedMocksPending(db, A);
    expect(readMocksPending(db)).toEqual({ p1: 0, p2: 0 });

    const changes = [
      upsert('p1', [mock('both', { body: 'server' }), mock('theirs')]),
      upsert('p2', [mock('same'), mock('extra')]),
      upsert('n1', [mock('team')]),
    ];
    expect(applyMocksBackfill(db, A, changes, 50)).toEqual({ updated: 2, markedDirty: 1 });
    expect(mocksOf('p1')).toEqual(['both', 'theirs', 'mine']);
    expect((JSON.parse(row('p1').mocks) as Array<{ body: string }>)[0]!.body).toBe('server'); // incoming wins
    expect(row('p1')).toMatchObject({ dirty: 1, updated_at: 50 });
    expect(mocksOf('p2')).toEqual(['same', 'extra']);
    expect(row('p2').dirty).toBe(0); // nothing of ours was missing
    expect(mocksOf('n1')).toEqual(['team']);
    expect(row('n1').dirty).toBe(0);
    expect(readMocksPending(db)).toEqual({ p1: 50 }); // p2 left: nothing to push
    expect((db.prepare(`SELECT dirty FROM workspaces WHERE id = ?`).all(A)[0] as { dirty: number }).dirty).toBe(1);

    // Ack of the push that carried p1's mocks -> leaves pending.
    ackMocksPending(db, ['p1']);
    db.prepare(`UPDATE collections SET dirty = 0 WHERE id = 'p1'`).run();
    // Same server state again: nothing changes.
    const before = db.prepare(`SELECT * FROM collections ORDER BY id`).all();
    expect(applyMocksBackfill(db, A, [upsert('p1', JSON.parse(row('p1').mocks)), upsert('p2', JSON.parse(row('p2').mocks)), upsert('n1', [mock('team')])], 60)).toEqual({
      updated: 0,
      markedDirty: 0,
    });
    expect(db.prepare(`SELECT * FROM collections ORDER BY id`).all()).toEqual(before);
    expect(readMocksPending(db)).toEqual({});
  });

  it('pending rows the server does not know are marked dirty after it; other workspaces are not touched', () => {
    addCollection('new', A, [mock('m')]);
    addCollection('otherWs', B, [mock('m')]);
    seedMocksPending(db, A);
    seedMocksPending(db, B);
    expect(applyMocksBackfill(db, A, [], 70)).toEqual({ updated: 0, markedDirty: 1 });
    expect(row('new').dirty).toBe(1);
    expect(row('otherWs').dirty).toBe(0);
    expect(readMocksPending(db)).toEqual({ new: 70, otherWs: 0 });
  });

  it('viewer workspace: clean rows get the server list, a dirty row is skipped, nothing is marked dirty', () => {
    addCollection('vc', V, []);
    // A view-only change stuck from before the demotion (written while still editor).
    db.prepare(`UPDATE workspaces SET role = 'EDITOR' WHERE id = ?`).run(V);
    addCollection('vd', V, [], { dirty: 1 });
    db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(V);
    expect(applyMocksBackfill(db, V, [upsert('vc', [mock('t')]), upsert('vd', [mock('t')])], 80)).toEqual({
      updated: 1,
      markedDirty: 0,
    });
    expect(mocksOf('vc')).toEqual(['t']);
    expect(row('vc').dirty).toBe(0);
    expect(mocksOf('vd')).toEqual([]);
  });

  it('a pulled delete of a pending collection drops it from pending', () => {
    addCollection('p', A, [mock('m')]);
    seedMocksPending(db, A);
    applyMocksBackfill(db, A, [{ op: 'delete', table: 'collection', rowId: 'p' }], 90);
    expect(readMocksPending(db)).toEqual({});
  });
});

describe('countDeviceOnlyMocks (R4)', () => {
  const merged = (ws: string) =>
    db.prepare(`INSERT INTO app_state (key, value) VALUES (?, '["mocks"]')`).run(`sync.backfill.${ws}`);
  it('counts live collections whose mock list cannot sync (over the caps), not empty or valid lists', () => {
    addCollection('ok', A, [mock('a')]);
    addCollection('empty', A, []);
    addCollection('over', A, Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`)));
    addCollection('gone', A, Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`)), { deleted: 5 });
    merged(A);
    expect(countDeviceOnlyMocks(db, A)).toBe(1);
    expect(countDeviceOnlyMocks(db, B)).toBe(0);
  });

  it('counts a clean row still in mocks.pending (acked without its mocks before the first pull), not a pending row that is dirty', () => {
    addCollection('acked', A, [mock('a')]);
    addCollection('queued', A, [mock('b')], { dirty: 1, updated: 5 });
    // Before the workspace's merge ran, every clean local list is unconfirmed.
    expect(countDeviceOnlyMocks(db, A)).toBe(1);
    seedMocksPending(db, A);
    merged(A);
    expect(countDeviceOnlyMocks(db, A)).toBe(1);
    writeMocksPending(db, {});
    expect(countDeviceOnlyMocks(db, A)).toBe(0); // merged and confirmed
  });
});

describe("(c) the user's own unpushed mock edits win on the same id", () => {
  const bodies = (id: string) => (JSON.parse(row(id).mocks) as Array<{ id: string; body: string }>).map((m) => [m.id, m.body]);

  it('backfill, pending row with own edits (mark 0): local mock kept on the same id, server-only mocks added, row stays dirty', () => {
    addCollection('c1', A, [mock('m1', { body: 'mine' }), mock('own')], { dirty: 1, updated: 5 });
    seedMocksPending(db, A); // already dirty with the user's edits: pending 0
    applyMocksBackfill(db, A, [upsert('c1', [mock('m1', { body: 'server' }), mock('theirs')])], 50);
    expect(bodies('c1')).toEqual([
      ['m1', 'mine'],
      ['theirs', '{}'],
      ['own', '{}'],
    ]);
    expect(row('c1').dirty).toBe(1);
    expect(readMocksPending(db)).toEqual({ c1: 0 });
  });

  it('backfill, dirty row that is not pending: no longer replaces the whole local list; local wins on the same id', () => {
    addCollection('c1', A, [mock('m1', { body: 'mine' }), mock('own')], { dirty: 1, updated: 5 });
    applyMocksBackfill(db, A, [upsert('c1', [mock('m1', { body: 'server' })])], 50);
    expect(bodies('c1')).toEqual([
      ['m1', 'mine'],
      ['own', '{}'],
    ]);
    expect(row('c1').dirty).toBe(1);
    // A clean row still takes the server list as is.
    addCollection('c2', A, [mock('a')]);
    applyMocksBackfill(db, A, [upsert('c2', [mock('b')])], 60);
    expect(mocksOf('c2')).toEqual(['b']);
    expect(row('c2').dirty).toBe(0);
  });

  it('merge-only dirty row (only our earlier union): the server version wins on the same id as before', () => {
    addCollection('c1', A, [mock('m1', { body: 'mine' })]);
    seedMocksPending(db, A);
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1')])], 10); // union: dirty, merge-only
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1'), mock('m1', { body: 'server' })])], 20);
    expect(bodies('c1')).toEqual([
      ['s1', '{}'],
      ['m1', 'server'],
    ]);
  });

  it('regular pull (planPulledMocks): a dirty non-pending row keeps its same-id mock and stays dirty; key order alone is no change', () => {
    const local = [mock('m1', { body: 'mine' }), mock('own')];
    const plan = planPulledMocks({ id: 'c1', mocks: JSON.stringify(local), dirty: 1, updatedAt: 5 }, [mock('m1', { body: 'server' }), mock('t')], {}, 9);
    expect(plan.dirty).toBe(true);
    expect(plan.mergeOnlyDirty).toBe(false);
    expect((JSON.parse(plan.mocks) as Array<{ id: string; body: string }>).map((m) => [m.id, m.body])).toEqual([
      ['m1', 'mine'],
      ['t', '{}'],
      ['own', '{}'],
    ]);
    const reordered = Object.fromEntries(Object.entries(mock('a')).reverse());
    expect(unionLocalWins([mock('a')], [reordered]).changed).toBe(false);
    // A clean row: the server's list as before.
    const clean = planPulledMocks({ id: 'c1', mocks: JSON.stringify(local), dirty: 0, updatedAt: 5 }, [mock('t')], {}, 9);
    expect(clean).toMatchObject({ dirty: false, mocks: JSON.stringify([mock('t')]) });
  });
});

describe('viewer read-only (F1 trigger covers mocks)', () => {
  it('a viewer cannot change mocks locally; a pull (dirty = 0) still writes them', () => {
    addCollection('vc', V, []);
    expect(() =>
      db.prepare(`UPDATE collections SET mocks = ?, dirty = 1 WHERE id = 'vc'`).run(JSON.stringify([mock('x')])),
    ).toThrow(READ_ONLY_ERROR);
    db.prepare(`UPDATE collections SET mocks = ?, dirty = 0 WHERE id = 'vc'`).run(JSON.stringify([mock('x')]));
    expect(mocksOf('vc')).toEqual(['x']);
  });
});

describe('caps (100 mocks, 128 KB per body, 512 KB per collection)', () => {
  it('the shared schema and the main-side checks agree', () => {
    const tooMany = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    const bigBody = [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES + 1) })];
    const bigTotal = Array.from({ length: 5 }, (_, i) => mock(`t${i}`, { body: 'y'.repeat(MOCK_BODY_MAX_BYTES - 10) }));
    for (const bad of [tooMany, bigBody, bigTotal]) {
      expect(mocksCapError(bad)).not.toBeNull();
      expect(CollectionMocks.safeParse(bad).success).toBe(false);
      expect(pushableMocks(JSON.stringify(bad))).toBeNull();
    }
    const ok = Array.from({ length: MOCKS_MAX_PER_COLLECTION }, (_, i) => mock(`m${i}`));
    expect(mocksCapError(ok)).toBeNull();
    expect(pushableMocks(JSON.stringify(ok))).toHaveLength(MOCKS_MAX_PER_COLLECTION);
    expect(pushableMocks('not json')).toBeNull();
    expect(pushableMocks(JSON.stringify([{ id: 'x', status: 9999 }]))).toBeNull(); // invalid shape never queued
  });

  it('an edit that grows a list past the caps is refused before anything is written; an over-cap legacy list may shrink', () => {
    const tooMany = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    expect(() => assertMocksEdit(tooMany, '[]')).toThrow(MOCKS_TOO_LARGE);
    expect(() => assertMocksEdit([mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES + 1) })], '[]')).toThrow(
      MOCKS_TOO_LARGE,
    );
    const legacy = [...tooMany, mock('extra')];
    expect(() => assertMocksEdit(tooMany, JSON.stringify(legacy))).not.toThrow(); // shrinking
    expect(() => assertMocksEdit([...legacy, mock('more')], JSON.stringify(legacy))).toThrow(MOCKS_TOO_LARGE);
    expect(() => assertMocksEdit([mock('a')], '[]')).not.toThrow();
  });
});

describe('mock route table queries', () => {
  it('lists only enabled mocks of live collections of one workspace', () => {
    addCollection('a1', A, [mock('on'), mock('off', { enabled: false })]);
    addCollection('a2', A, [mock('gone')], { deleted: 3 });
    addCollection('b1', B, [mock('other')]);
    expect(listEnabledMocks(db, A).map((m) => m.id)).toEqual(['on']);
    expect(listEnabledMocks(db, B).map((m) => m.id)).toEqual(['other']);
  });

  it('the one-off merge invalidates the route table only when it wrote something', () => {
    addCollection('n1', A, []);
    const v0 = mockRoutesVersion();
    applyMocksBackfill(db, A, [upsert('n1', [])], 5);
    expect(mockRoutesVersion()).toBe(v0);
    applyMocksBackfill(db, A, [upsert('n1', [mock('t')])], 6);
    expect(mockRoutesVersion()).toBe(v0 + 1);
    invalidateMockRoutes();
    expect(mockRoutesVersion()).toBe(v0 + 2);
  });
});

// ── Functional-test additions (adversarial) ──────────────────────────────

describe('F3 functional: cap boundaries in main (assertMocksEdit / pushableMocks)', () => {
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  const listOfBytes = (target: number) => {
    const full = (i: number) => mock(`f${i}`, { body: 'x'.repeat(MOCK_BODY_MAX_BYTES) });
    const list = [full(0), full(1), full(2), mock('tail', { body: '' })];
    list[3] = mock('tail', { body: 'z'.repeat(target - bytes(list)) });
    expect(bytes(list)).toBe(target);
    return list;
  };

  it('exact boundaries are accepted and one over is refused before queuing (count, body ASCII and multibyte, total)', () => {
    const cases: Array<[string, unknown[], boolean]> = [
      ['100 mocks', Array.from({ length: 100 }, (_, i) => mock(`m${i}`)), true],
      ['101 mocks', Array.from({ length: 101 }, (_, i) => mock(`m${i}`)), false],
      ['128 KB body', [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES) })], true],
      ['128 KB + 1 body', [mock('b', { body: 'x'.repeat(MOCK_BODY_MAX_BYTES + 1) })], false],
      ['128 KB multibyte body', [mock('b', { body: 'é'.repeat(MOCK_BODY_MAX_BYTES / 2) })], true],
      ['128 KB + 2 multibyte body', [mock('b', { body: 'é'.repeat(MOCK_BODY_MAX_BYTES / 2 + 1) })], false],
      ['512 KB total', listOfBytes(512 * 1024), true],
      ['512 KB + 1 total', listOfBytes(512 * 1024 + 1), false],
    ];
    for (const [label, list, ok] of cases) {
      if (ok) {
        expect(() => assertMocksEdit(list, '[]'), label).not.toThrow();
        expect(pushableMocks(JSON.stringify(list)), label).not.toBeNull();
      } else {
        expect(() => assertMocksEdit(list, '[]'), label).toThrow(MOCKS_TOO_LARGE);
        expect(pushableMocks(JSON.stringify(list)), label).toBeNull();
      }
    }
  });

  it('an over-cap legacy list may shrink but never grow, at the byte level too, and a same-size edit is refused', () => {
    const legacy = listOfBytes(512 * 1024 + 500);
    const json = JSON.stringify(legacy);
    expect(() => assertMocksEdit(legacy.slice(0, 3), json)).not.toThrow(); // shrinking by count and size
    const grown = legacy.map((m, i) => (i === 3 ? { ...m, body: m.body + 'x' } : m));
    expect(() => assertMocksEdit(grown, json)).toThrow(MOCKS_TOO_LARGE); // same count, one byte more
    expect(() => assertMocksEdit([...legacy, mock('n')], json)).toThrow(MOCKS_TOO_LARGE);
  });

  it('a row with 512 KB of mocks and a 200 K description packs into chunks within the push limits (worst-case escapes travel alone)', async () => {
    const { packChunks, serializeChange } = await import('../sync/push-policy');
    const { PUSH_CHUNK_MAX_BYTES, PUSH_SINGLE_CHANGE_MAX_BYTES, PUSH_CHUNK_MAX_CHANGES } = await import('@volt/shared');
    const mocks = listOfBytes(512 * 1024);
    for (const description of ['d'.repeat(200_000), '\u0001'.repeat(200_000), '日'.repeat(200_000)]) {
      const big = serializeChange(
        { table: 'collection', rowId: 'c', op: 'upsert', data: { id: 'c', name: 'N', description, variables: [], mocks } },
        'N',
      );
      const small = Array.from({ length: 300 }, (_, i) =>
        serializeChange({ table: 'request', rowId: `r${i}`, op: 'upsert', data: { id: `r${i}`, name: 'x'.repeat(2000) } }, 'r'),
      );
      const oversize: unknown[] = [];
      const chunks = [...packChunks([small[0]!, big, ...small.slice(1)], (o) => oversize.push(o))];
      expect(oversize, `description ${description.slice(0, 1)}`).toEqual([]);
      expect(big.bytes).toBeLessThanOrEqual(PUSH_SINGLE_CHANGE_MAX_BYTES);
      for (const c of chunks) {
        expect(c.length).toBeLessThanOrEqual(PUSH_CHUNK_MAX_CHANGES);
        const total = c.reduce((n, x) => n + x.bytes, 0);
        if (c.length > 1) expect(total).toBeLessThanOrEqual(PUSH_CHUNK_MAX_BYTES);
      }
      expect(chunks.flat().filter((x) => x === big)).toHaveLength(1);
    }
  });
});

describe('F3 functional: one-off merge, adversarial', () => {
  it('interrupted merge (crash after the merge, before the flag or the ack): the rerun merges again, keeps our extras, picks up what a teammate added meanwhile', () => {
    addCollection('c1', A, [mock('x')]);
    seedMocksPending(db, A);
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1')])], 10);
    expect(mocksOf('c1')).toEqual(['s1', 'x']);
    expect(row('c1').dirty).toBe(1);
    const afterFirst = readMocksPending(db);
    // Crash here: no ack, the `mocks` backfill entry was never written. Restart: seed again, pull again.
    expect(seedMocksPending(db, A)).toBe(0); // idempotent
    expect(readMocksPending(db)).toEqual(afterFirst);
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1'), mock('s2')])], 20);
    expect(mocksOf('c1')).toEqual(['s1', 's2', 'x']);
    expect(row('c1').dirty).toBe(1);
    expect(Object.keys(readMocksPending(db))).toEqual(['c1']);
    // Rerun with identical input changes nothing.
    const snap = row('c1').mocks;
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1'), mock('s2')])], 30);
    expect(row('c1').mocks).toBe(snap);
    expect(row('c1').dirty).toBe(1);
    // The pending stamp follows the row's own updated_at, so a later pull still sees "merge-only" (no conflict).
    expect(readMocksPending(db)).toEqual({ c1: row('c1').updated_at });
  });

  it('crash after the push succeeded but before the ack: the next pull returns our own push, nothing is recorded as a conflict, the id leaves pending, the row ends clean with the same list', () => {
    addCollection('c1', A, [mock('x')]);
    seedMocksPending(db, A);
    applyMocksBackfill(db, A, [upsert('c1', [mock('s1')])], 10);
    const r = row('c1');
    const own = [mock('s1'), mock('x')];
    const pending = readMocksPending(db);
    const plan = planPulledMocks({ id: 'c1', mocks: r.mocks, dirty: 1, updatedAt: r.updated_at }, own, pending, 99);
    expect(plan.mergeOnlyDirty).toBe(true); // queries.applyPulledChange records no conflict for this
    expect(plan.dirty).toBe(false);
    expect(plan.pendingChanged).toBe(true);
    expect(pending).toEqual({});
    expect((JSON.parse(plan.mocks) as Array<{ id: string }>).map((m) => m.id)).toEqual(['s1', 'x']);
  });

  it('a failure in the middle of the backfill rolls everything back: no row, no pending entry, no workspace flag changes', () => {
    addCollection('good', A, [mock('g')]);
    addCollection('bad', A, [mock('b')]);
    seedMocksPending(db, A);
    const before = JSON.stringify([row('good'), row('bad'), readMocksPending(db), db.prepare(`SELECT dirty FROM workspaces WHERE id = ?`).all(A)]);
    db.exec(`CREATE TRIGGER boom BEFORE UPDATE ON collections WHEN NEW.id = 'bad' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() =>
      applyMocksBackfill(db, A, [upsert('good', [mock('t1')]), upsert('bad', [mock('t2')])], 50),
    ).toThrow(/boom/);
    expect(JSON.stringify([row('good'), row('bad'), readMocksPending(db), db.prepare(`SELECT dirty FROM workspaces WHERE id = ?`).all(A)])).toBe(before);
    db.exec(`DROP TRIGGER boom`);
    applyMocksBackfill(db, A, [upsert('good', [mock('t1')]), upsert('bad', [mock('t2')])], 51); // the retry completes
    expect(mocksOf('good')).toEqual(['t1', 'g']);
    expect(mocksOf('bad')).toEqual(['t2', 'b']);
  });

  it('mocks added after the desktop upgrade but before the backend upgrade are picked up by the first v3 seed (not lost, not overwritten)', () => {
    addCollection('old', A, []); // exists at upgrade time with no mocks
    // ... weeks pass on a v1/v2 backend: the user adds mocks (collection dirty or clean) and creates a new folder
    db.prepare(`UPDATE collections SET mocks = ?, dirty = 1, updated_at = 5 WHERE id = 'old'`).run(JSON.stringify([mock('late')]));
    addCollection('fresh', A, [mock('fresh-1')], { dirty: 1, updated: 6 });
    expect(readMocksPending(db)).toEqual({}); // nothing seeded at startup
    expect(seedMocksPending(db, A)).toBe(2); // first v3 pull
    applyMocksBackfill(db, A, [upsert('old', [mock('theirs')])], 70); // 'fresh' is unknown to the server
    expect(mocksOf('old')).toEqual(['theirs', 'late']);
    expect(row('old').dirty).toBe(1);
    expect(mocksOf('fresh')).toEqual(['fresh-1']);
    expect(row('fresh').dirty).toBe(1);
  });

  it('after the merge ran, a mock a teammate deletes is not resurrected by a later pull (also not when the union had added nothing)', () => {
    addCollection('c1', A, [mock('a'), mock('b')]);
    addCollection('c2', A, [mock('a'), mock('b')]);
    seedMocksPending(db, A);
    // c1: the server already has both mocks (union adds nothing) -> leaves pending at once.
    // c2: the union adds a local mock -> pending until the ack.
    applyMocksBackfill(db, A, [upsert('c1', [mock('a'), mock('b')]), upsert('c2', [mock('a')])], 10);
    expect(Object.keys(readMocksPending(db))).toEqual(['c2']);
    ackMocksPending(db, ['c2']); // our push landed
    expect(readMocksPending(db)).toEqual({});
    // Teammate deletes mock b in both collections; the later pull (no pending) takes their list.
    for (const id of ['c1', 'c2']) {
      const r = row(id);
      const plan = planPulledMocks({ id, mocks: r.mocks, dirty: 0, updatedAt: r.updated_at }, [mock('a')], readMocksPending(db), 99);
      expect((JSON.parse(plan.mocks) as Array<{ id: string }>).map((m) => m.id), id).toEqual(['a']);
      expect(plan.dirty).toBe(false);
    }
  });

  it('over-cap union: the id leaves pending, the row is not marked dirty, and later pulls leave the device-only list alone', () => {
    const local = Array.from({ length: 99 }, (_, i) => mock(`l${i}`));
    addCollection('c1', A, local);
    seedMocksPending(db, A);
    applyMocksBackfill(db, A, [upsert('c1', [mock('t1'), mock('t2'), mock('t3')])], 10);
    expect(row('c1').dirty).toBe(0);
    expect(readMocksPending(db)).toEqual({});
    const r = row('c1');
    expect(pushableMocks(r.mocks)).toBeNull(); // 102 mocks: stays on this device
    const plan = planPulledMocks({ id: 'c1', mocks: r.mocks, dirty: 0, updatedAt: r.updated_at }, [mock('zzz')], {}, 99);
    expect(plan.mocks).toBe(r.mocks);
  });

  it('pending is bounded by the number of collections and a re-seed never grows it', () => {
    for (let i = 0; i < 300; i++) addCollection(`k${i}`, A, [mock(`m${i}`)]);
    expect(seedMocksPending(db, A)).toBe(300);
    expect(seedMocksPending(db, A)).toBe(0);
    expect(Object.keys(readMocksPending(db))).toHaveLength(300);
    applyMocksBackfill(db, A, [], 10); // server knows none of them: all marked dirty, all stay pending until acked
    expect(Object.keys(readMocksPending(db))).toHaveLength(300);
    ackMocksPending(db, Array.from({ length: 300 }, (_, i) => `k${i}`));
    expect(readMocksPending(db)).toEqual({});
    expect(db.prepare(`SELECT count(*) AS n FROM app_state WHERE key = ?`).all(MOCKS_PENDING_KEY)).toEqual([{ n: 0 }]);
  });
});

describe('F3 functional: every collection write path invalidates the mock route table', () => {
  // Better-sqlite3 cannot load under Node, so queries.ts cannot run here. This reads the code:
  // every top-level function that writes the collections table must call invalidateMockRoutes().
  // createCollection is the one exception: it inserts a row with the default empty mocks.
  it('no function in electron/ writes `collections` without calling invalidateMockRoutes()', async () => {
    const fs = (process as unknown as { getBuiltinModule: <T>(id: string) => T }).getBuiltinModule<typeof import('node:fs')>('node:fs');
    const path = (process as unknown as { getBuiltinModule: <T>(id: string) => T }).getBuiltinModule<typeof import('node:path')>('node:path');
    const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) files.push(p);
      }
    };
    walk(root);
    const writes = /(?:update|insert|delete)\(collections\)|(?:UPDATE collections|INSERT(?: OR \w+)? INTO collections|DELETE FROM collections)|\$\{table\}\s+SET/;
    const offenders: string[] = [];
    const seen: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf-8');
      for (const part of src.split(/^(?=(?:export )?(?:async )?function )/m)) {
        const m = /^(?:export )?(?:async )?function (\w+)/.exec(part);
        if (!m || !writes.test(part)) continue;
        seen.push(`${path.basename(f)}:${m[1]}`);
        // clearDirtyFlags (F4-02) writes only remote_revision, dirty and the "last edited by" columns of an acked row.
        const exempt = ['createCollection', 'discardLocalChangesTx', 'clearDirtyFlags'];
        if (!part.includes('invalidateMockRoutes()') && !exempt.includes(m[1]!)) offenders.push(`${path.basename(f)}:${m[1]}`);
      }
    }
    expect(seen).toEqual(expect.arrayContaining(['queries.ts:updateCollection', 'queries.ts:softDeleteCollection', 'queries.ts:duplicateCollection', 'queries.ts:applyPulledChange', 'mocks-sync.ts:applyMocksBackfill']));
    expect(offenders).toEqual([]);
    // createCollection inserts without a mocks value (column default '[]').
    const q = fs.readFileSync(path.join(root, 'core/db/queries.ts'), 'utf-8');
    const create = q.slice(q.indexOf('export function createCollection'), q.indexOf('export function getCollection'));
    expect(create).not.toMatch(/mocks/);
    // discardLocalChanges (dynamic SQL in readonly.ts) and workspace removal call it too.
    const discard = q.slice(q.indexOf('export function discardLocalChanges('));
    expect(discard.slice(0, 400)).toContain('invalidateMockRoutes()');
    const del = q.slice(q.indexOf('export function deleteWorkspaceLocal'), q.indexOf('export function setActiveEnvironment'));
    expect(del).toContain('invalidateMockRoutes()');
  });
});

describe('F3 functional: large workspace (5,000 requests, 130 collections x 40 mocks of 1 KB)', () => {
  // Wall-clock bounds: retried because parallel test files on a busy machine stretch a 130 ms block past the limit.
  it('seed, backfill, route build, push serialization and pull planning on real SQLite: reports peak memory and the longest synchronous block', { retry: 2 }, () => {
    const body = 'b'.repeat(1000);
    const insReq = db.prepare(`INSERT INTO api_requests (id, workspace_id) VALUES (?, ?)`);
    db.exec('BEGIN');
    for (let i = 0; i < 5000; i++) insReq.run(`r${i}`, A);
    for (let c = 0; c < 130; c++) {
      addCollection(`big${c}`, A, Array.from({ length: 40 }, (_, i) => mock(`m${c}-${i}`, { body })));
    }
    db.exec('COMMIT');
    let longest = 0;
    let worst = '';
    const timed = <T,>(label: string, fn: () => T): T => {
      const t = performance.now();
      const out = fn();
      const dt = performance.now() - t;
      if (dt > longest) {
        longest = dt;
        worst = label;
      }
      return out;
    };
    const baseline = process.memoryUsage();
    let peakRss = baseline.rss;
    let peakHeap = baseline.heapUsed;
    const sample = () => {
      const m = process.memoryUsage();
      peakRss = Math.max(peakRss, m.rss);
      peakHeap = Math.max(peakHeap, m.heapUsed);
    };
    timed('seedMocksPending', () => seedMocksPending(db, A));
    sample();
    const changes = Array.from({ length: 130 }, (_, c) =>
      upsert(`big${c}`, Array.from({ length: 40 }, (_, i) => mock(`t${c}-${i}`, { body }))),
    );
    sample();
    const res = timed('applyMocksBackfill', () => applyMocksBackfill(db, A, changes, 10));
    sample();
    expect(res.markedDirty).toBe(130);
    expect(mocksOf('big0')).toHaveLength(80);
    const total = timed('listEnabledMocks (route build)', () => listEnabledMocks(db, A));
    sample();
    expect(total.length).toBe(130 * 80);
    const rows = db.prepare(`SELECT mocks FROM collections WHERE workspace_id = ?`).all(A) as Array<{ mocks: string }>;
    timed('pushableMocks x130', () => {
      for (const r of rows) pushableMocks(r.mocks);
    });
    sample();
    let perCall = 0;
    const callMs: number[] = [];
    timed('planPulledMocks x130 (one pull applying every collection)', () => {
      for (let c = 0; c < 130; c++) {
        const r = row(`big${c}`);
        const t = performance.now();
        planPulledMocks({ id: `big${c}`, mocks: r.mocks, dirty: r.dirty, updatedAt: r.updated_at }, changes[c]!.data!.mocks, null, 99);
        callMs[c] = performance.now() - t;
      }
    });
    // A slow call is timed twice more (best of 3): every collection is still
    // bounded, but a GC pause or a busy CPU (parallel test files) is not its cost.
    for (let c = 0; c < 130; c++) {
      let best = callMs[c]!;
      for (let k = 0; k < 2 && best >= 20; k++) {
        const r = row(`big${c}`);
        const t = performance.now();
        planPulledMocks({ id: `big${c}`, mocks: r.mocks, dirty: r.dirty, updatedAt: r.updated_at }, changes[c]!.data!.mocks, null, 99);
        best = Math.min(best, performance.now() - t);
      }
      perCall = Math.max(perCall, best);
    }
    console.log(`[F3-03 large] planPulledMocks per collection (80 mocks of 1 KB): max ${perCall.toFixed(2)} ms`);
    expect(perCall).toBeLessThan(20);
    sample();
    // The longest single synchronous block is the max over the per-call timings above (each call is one block).
    console.log(
      `[F3-03 large] longest block ${longest.toFixed(1)} ms (${worst}); peak rss ${((peakRss - baseline.rss) / 1048576).toFixed(1)} MB over baseline, peak heap +${((peakHeap - baseline.heapUsed) / 1048576).toFixed(1)} MB`,
    );
    expect(longest).toBeLessThan(250);
  });
});
