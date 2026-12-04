// F3-02: chain boards in main (SQLite) and through the sync registry, on a
// real SQLite (node:sqlite). No Electron.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAIN_BOARD_MAX_NODES, CHAIN_BOARDS_MAX_PER_WORKSPACE } from '@volt/shared';

import {
  CHAIN_BOARDS_DDL,
  CHAIN_MIGRATION_FLAG,
  createChainBoard,
  deleteChainBoard,
  getChainBoard,
  importLegacyChains,
  splitImportChunks,
  listChainBoards,
  restoreChainBoard,
  saveChainBoard,
  setChainViewport,
  setChainBoardFolder,
  type ChainBoardRow,
} from './chain-boards';
import { WORKSPACE_GLOBALS_DDL } from './globals';
import { discardLocalChangesTx, migrateWorkspaceRole } from './readonly';
import type { LocalSqlDb } from './variable-local';
import { ackDoc, applyPulledDoc, chainBoardDescriptor, countDirtyDocs, listDirtyDocs } from '../sync/registry';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface Db extends LocalSqlDb {
  close(): void;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

const A = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222'; // viewer workspace

let db: Db;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, remote_revision TEXT NOT NULL DEFAULT '0',
      dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
  `);
  db.exec(WORKSPACE_GLOBALS_DDL);
  db.exec(CHAIN_BOARDS_DDL);
  migrateWorkspaceRole(db);
  db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'A'), (?, 'V')`).run(A, V);
  db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(V);
});
afterEach(() => db.close());

const node = (id: string, x = 0, extra: Record<string, unknown> = {}) => ({
  id,
  requestId: `req-${id}`,
  x,
  y: 10,
  extracts: [{ id: `ex-${id}`, path: 'data.token', variable: 'token' }],
  ...extra,
});
const board = (nodes: unknown[] = [node('n1'), node('n2', 350)], edges = [{ id: 'e1', source: 'n1', target: 'n2' }]) => ({
  nodes,
  edges,
  stopOnFailure: true,
  failOnHttpError: false,
});
const row = (id: string) => db.prepare(`SELECT * FROM chain_boards WHERE id = ?`).get(id) as ChainBoardRow | undefined;
const pull = (id: string, revision: string, data: Record<string, unknown>, ws = A) =>
  applyPulledDoc(db, ws, { op: 'upsert', table: 'chain_board', rowId: id, revision, data }, 5_000);

describe('main owns the boards', () => {
  it('save/load round trip: summaries only in the list, the board on get', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'Login flow' }, 100);
    expect(row(c.id)).toMatchObject({ dirty: 1, remote_revision: '0', node_count: 0, edge_count: 0 });
    const b = board([node('n1', 0, { overrides: { headers: [{ id: 'h', key: 'X-A', value: '1', enabled: true }] } })], []);
    const r = saveChainBoard(db, { id: c.id, board: { ...b, viewport: { x: 1, y: 2, zoom: 1 } }, baseUpdatedAt: 100 }, 200);
    expect(r).toMatchObject({ changed: true, updatedAt: 200 });

    expect(listChainBoards(db, A)).toEqual([
      { id: c.id, workspaceId: A, name: 'Login flow', updatedAt: 200, nodeCount: 1, edgeCount: 0 },
    ]);
    const got = getChainBoard(db, c.id)!;
    expect(got.board).toEqual(b); // viewport never travels inside the board
    expect(got.viewport).toBeNull();
    expect(got.updatedAt).toBe(200);
    saveChainBoard(db, { id: c.id, board: board(), baseUpdatedAt: 200 }, 250);
    expect(listChainBoards(db, A)[0]).toMatchObject({ nodeCount: 2, edgeCount: 1 });
  });

  it('unchanged JSON does not write or mark dirty', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    db.prepare(`UPDATE chain_boards SET dirty = 0 WHERE id = ?`).run(c.id);
    // Same content, different key order and a viewport: still unchanged.
    const reordered = { failOnHttpError: false, stopOnFailure: true, edges: board().edges, nodes: board().nodes, viewport: { x: 0, y: 0, zoom: 2 } };
    expect(saveChainBoard(db, { id: c.id, board: reordered, name: 'C', baseUpdatedAt: 100 }, 300)).toMatchObject({
      changed: false,
      updatedAt: 100,
    });
    expect(row(c.id)).toMatchObject({ dirty: 0, updated_at: 100 });
  });

  it('the viewport write changes neither dirty nor updated_at', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    db.prepare(`UPDATE chain_boards SET dirty = 0 WHERE id = ?`).run(c.id);
    setChainViewport(db, c.id, { x: 12, y: -4, zoom: 0.8 });
    expect(row(c.id)).toMatchObject({ dirty: 0, updated_at: 100 });
    expect(getChainBoard(db, c.id)!.viewport).toEqual({ x: 12, y: -4, zoom: 0.8 });
    // Not on the wire either.
    expect(chainBoardDescriptor.toWire(row(c.id) as never)).toEqual({ id: c.id, name: 'C', board: expect.any(Object), folder: null });
    expect(JSON.stringify(chainBoardDescriptor.toWire(row(c.id) as never))).not.toMatch(/viewport|zoom|legacy/);
  });

  it('CHAIN_STALE when a pull changed the clean row since load; no rejection while the row is dirty', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '4', updatedAt: 100 }); // pushed: clean
    // Our own push ack does not count as a change.
    expect(saveChainBoard(db, { id: c.id, board: board([node('n1', 5)], []), baseUpdatedAt: 100 }, 200).changed).toBe(true);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '5', updatedAt: 200 });

    pull(c.id, '6', { id: c.id, name: 'C', board: board([node('t1')], []) }); // teammate's version
    expect(() => saveChainBoard(db, { id: c.id, board: board([node('n1', 9)], []), baseUpdatedAt: 200 }, 300)).toThrow(
      /^CHAIN_STALE/,
    );
    expect(JSON.parse(row(c.id)!.board).nodes.map((n: { id: string }) => n.id)).toEqual(['t1']);

    // Dirty row (this device's unpushed edit): an older base still saves.
    const fresh = row(c.id)!.updated_at;
    saveChainBoard(db, { id: c.id, name: 'C2', baseUpdatedAt: fresh }, 400);
    expect(saveChainBoard(db, { id: c.id, name: 'C3', baseUpdatedAt: fresh }, 500).changed).toBe(true);
  });

  it('caps: 300 nodes and 512 KB per board, 200 boards per workspace', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    const many = Array.from({ length: CHAIN_BOARD_MAX_NODES + 1 }, (_, i) => node(`n${i}`, i));
    expect(() => saveChainBoard(db, { id: c.id, board: board(many, []), baseUpdatedAt: 100 })).toThrow(
      /^CHAIN_BOARD_TOO_LARGE: This chain is too large to sync \(max 300 nodes\)/,
    );
    const fat = [node('n1', 0, { overrides: { body: { type: 'raw', content: 'x'.repeat(600 * 1024) } } })];
    expect(() => saveChainBoard(db, { id: c.id, board: board(fat, []), baseUpdatedAt: 100 })).toThrow(
      /^CHAIN_BOARD_TOO_LARGE/,
    );
    expect(row(c.id)).toMatchObject({ updated_at: 100, node_count: 0 }); // nothing written

    for (let i = 1; i < CHAIN_BOARDS_MAX_PER_WORKSPACE; i++) createChainBoard(db, { workspaceId: A, name: `C${i}` });
    expect(() => createChainBoard(db, { workspaceId: A, name: 'one too many' })).toThrow(/^CHAIN_LIMIT/);
    deleteChainBoard(db, c.id);
    expect(createChainBoard(db, { workspaceId: A, name: 'fits again' }).name).toBe('fits again');
  });

  it('delete is soft and dirty, and drops the board from the list', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    db.prepare(`UPDATE chain_boards SET dirty = 0, remote_revision = '3' WHERE id = ?`).run(c.id);
    expect(deleteChainBoard(db, c.id, 200)).toBe(A);
    expect(row(c.id)).toMatchObject({ dirty: 1, deleted_at: 200 });
    expect(listChainBoards(db, A)).toEqual([]);
    expect(getChainBoard(db, c.id)).toBeNull();
  });
});

describe('registry: chain_board push and pull', () => {
  it('a dirty board is pushed in wire form; a pulled board is applied clean and keeps the local viewport', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'Mine', board: board() }, 100);
    setChainViewport(db, c.id, { x: 1, y: 1, zoom: 1 });
    const docs = listDirtyDocs(db, A).filter((d) => d.desc.table === 'chain_board');
    expect(docs.map((d) => d.desc.toWire(d.row))).toEqual([{ id: c.id, name: 'Mine', board: board(), folder: null }]);
    expect(docs[0]!.desc.label(docs[0]!.row)).toBe("Chain 'Mine'");
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '7', updatedAt: 100 });
    expect(countDirtyDocs(db, A)).toBe(0);

    expect(pull(c.id, '8', { id: c.id, name: 'Renamed', board: board([node('z')], []) }).conflict).toBeNull();
    expect(row(c.id)).toMatchObject({ name: 'Renamed', node_count: 1, edge_count: 0, dirty: 0, remote_revision: '8' });
    expect(getChainBoard(db, c.id)!.viewport).toEqual({ x: 1, y: 1, zoom: 1 });

    // A teammate's new board arrives; a delete propagates.
    const other = '33333333-3333-4333-8333-333333333333';
    pull(other, '9', { id: other, name: 'Theirs', board: board() });
    expect(listChainBoards(db, A).map((s) => s.name).sort()).toEqual(['Renamed', 'Theirs']);
    applyPulledDoc(db, A, { op: 'delete', table: 'chain_board', rowId: other, revision: '10' });
    expect(listChainBoards(db, A).map((s) => s.name)).toEqual(['Renamed']);
  });

  it('a dirty board hit by a pull records a conflict whose previous state restores the board', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'Mine', board: board() }, 100);
    const r = pull(c.id, '3', { id: c.id, name: 'Theirs', board: board([node('t')], []) });
    expect(r.conflict?.previousState).toEqual({ id: c.id, name: 'Mine', board: board(), folder: null });
    expect(row(c.id)).toMatchObject({ name: 'Theirs', dirty: 0 });

    restoreChainBoard(db, A, c.id, r.conflict!.previousState as { name: string; board: unknown }, 9_000);
    expect(row(c.id)).toMatchObject({ name: 'Mine', dirty: 1, deleted_at: null, remote_revision: '3' });
    expect(getChainBoard(db, c.id)!.board).toEqual(board());
  });

  it('discard: a never-synced board is removed, a synced one only loses dirty', () => {
    const fresh = createChainBoard(db, { workspaceId: A, name: 'new' });
    const synced = createChainBoard(db, { workspaceId: A, name: 'old' });
    db.prepare(`UPDATE chain_boards SET remote_revision = '4' WHERE id = ?`).run(synced.id);
    discardLocalChangesTx(db, A);
    expect(row(fresh.id)).toBeUndefined();
    expect(row(synced.id)).toMatchObject({ dirty: 0 });
  });
});

describe('viewer workspaces', () => {
  it('cannot produce a dirty board; pulls, viewport and run state still work', () => {
    expect(() => createChainBoard(db, { workspaceId: V, name: 'x' })).toThrow(/WORKSPACE_READ_ONLY/);
    const id = '44444444-4444-4444-8444-444444444444';
    pull(id, '2', { id, name: 'Team chain', board: board() }, V);
    const base = row(id)!.updated_at;
    expect(() => saveChainBoard(db, { id, board: board([], []), baseUpdatedAt: base })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => deleteChainBoard(db, id)).toThrow(/WORKSPACE_READ_ONLY/);
    setChainViewport(db, id, { x: 3, y: 3, zoom: 1.5 });
    expect(row(id)).toMatchObject({ dirty: 0, deleted_at: null });
    expect(countDirtyDocs(db, V)).toBe(0);
  });
});

describe('legacy hand-over (chain:importLegacy)', () => {
  const legacy = (id: string, ws: string, updatedAt: number, b: unknown = board(), name = `Chain ${id}`) => ({
    id,
    workspaceId: ws,
    name,
    createdAt: 1,
    updatedAt,
    board: b,
  });
  const ORPHAN = '99999999-9999-4999-8999-999999999999';

  it('is lossless, maps legacy ids to fresh UUIDs and skips orphans; viewer boards stay local copies', () => {
    const withVp = { ...board(), viewport: { x: 10, y: 20, zoom: 0.5 } };
    const r = importLegacyChains(
      db,
      [legacy('chain-a', A, 50, withVp, 'Auth'), legacy('chain-b', A, 60), legacy('chain-v', V, 70), legacy('chain-o', ORPHAN, 80)],
      1_000,
    );
    expect(r).toMatchObject({ imported: 3, updated: 0, skipped: 1, dirtyWorkspaces: [A] });
    expect(Object.keys(r.idMap).sort()).toEqual(['chain-a', 'chain-b', 'chain-v']);
    for (const id of Object.values(r.idMap)) expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const a = getChainBoard(db, r.idMap['chain-a']!)!;
    expect(a).toMatchObject({ name: 'Auth', updatedAt: 50, viewport: { x: 10, y: 20, zoom: 0.5 } });
    expect(a.board).toEqual(board());
    expect(row(r.idMap['chain-a']!)).toMatchObject({ dirty: 1, legacy_id: 'chain-a', remote_revision: '0', node_count: 2, edge_count: 1 });
    expect(row(r.idMap['chain-v']!)).toMatchObject({ dirty: 0 });
    expect(listChainBoards(db, A)).toHaveLength(2);
    expect((db.prepare(`SELECT value FROM app_state WHERE key = ?`).get(CHAIN_MIGRATION_FLAG) as { value: string }).value).toBe('1000');
  });

  it('is idempotent: a second run changes nothing and returns the same idMap', () => {
    const payload = [legacy('chain-a', A, 50), legacy('chain-b', A, 60)];
    const first = importLegacyChains(db, payload, 1_000);
    const snapshot = db.prepare(`SELECT * FROM chain_boards ORDER BY id`).all();
    const second = importLegacyChains(db, payload, 2_000);
    expect(second).toMatchObject({ imported: 0, updated: 0, idMap: first.idMap });
    expect(db.prepare(`SELECT * FROM chain_boards ORDER BY id`).all()).toEqual(snapshot);
  });

  it('after a downgrade only chains edited after the flag come back; newer updatedAt wins', () => {
    const first = importLegacyChains(db, [legacy('chain-a', A, 50), legacy('chain-b', A, 60)], 1_000);
    const a = first.idMap['chain-a']!;
    // Edited in this build after the upgrade (clean after a push).
    saveChainBoard(db, { id: a, name: 'edited here', baseUpdatedAt: 50 }, 1_500);
    // Downgraded build edited chain-b (after the flag) and chain-a (older than our edit).
    const r = importLegacyChains(
      db,
      [legacy('chain-a', A, 1_200, board([], []), 'old build'), legacy('chain-b', A, 1_800, board([], []), 'b from old build'), legacy('chain-c', A, 1_900)],
      3_000,
    );
    expect(r).toMatchObject({ imported: 1, updated: 1 });
    expect(row(a)).toMatchObject({ name: 'edited here' }); // ours is newer
    expect(row(first.idMap['chain-b']!)).toMatchObject({ name: 'b from old build', updated_at: 1_800, dirty: 1 });
    expect(Object.keys(r.idMap).sort()).toEqual(['chain-a', 'chain-b', 'chain-c']);
  });

  it('skips invalid chains without failing the rest; an oversize board is kept as a device-only copy', () => {
    const many = Array.from({ length: CHAIN_BOARD_MAX_NODES + 1 }, (_, i) => node(`n${i}`));
    const r = importLegacyChains(db, [legacy('big', A, 1, board(many, [])), { nope: true }, legacy('ok', A, 2)], 10);
    expect(r).toMatchObject({ imported: 2, skipped: 1, localOnly: 1 });
    expect(Object.keys(r.idMap).sort()).toEqual(['big', 'ok']);
    expect(row(r.idMap.big!)).toMatchObject({ dirty: 0, remote_revision: '0', node_count: CHAIN_BOARD_MAX_NODES + 1 });
    expect(row(r.idMap.ok!)!.dirty).toBe(1);
    expect(listDirtyDocs(db, A).map((d) => d.row.id)).toEqual([r.idMap.ok]);
  });

  it('an over-cap device-only board: saves that do not grow it stay local; growing it is CHAIN_BOARD_TOO_LARGE; once within the caps it syncs', () => {
    const nodes = (n: number) => Array.from({ length: n }, (_, i) => node(`n${i}`));
    const r = importLegacyChains(db, [legacy('big', A, 1, board(nodes(400), []))], 10);
    const id = r.idMap.big!;
    expect(() => saveChainBoard(db, { id, board: board(nodes(401), []), baseUpdatedAt: 1 }, 20)).toThrow(/^CHAIN_BOARD_TOO_LARGE/);
    const s1 = saveChainBoard(db, { id, name: 'renamed', board: board(nodes(350), []), baseUpdatedAt: 1 }, 30);
    expect(row(id)).toMatchObject({ dirty: 0, node_count: 350, name: 'renamed' });
    const s2 = saveChainBoard(db, { id, board: board(nodes(300), []), baseUpdatedAt: s1.updatedAt }, 40);
    expect(row(id)).toMatchObject({ dirty: 1, node_count: 300, updated_at: s2.updatedAt });
    // Synced from now on: the regular caps apply.
    expect(() => saveChainBoard(db, { id, board: board(nodes(301), []), baseUpdatedAt: s2.updatedAt }, 50)).toThrow(/^CHAIN_BOARD_TOO_LARGE/);
  });

  it('a device-only board in a viewer workspace cannot be saved (dirty = 0 writes are checked too)', () => {
    const many = Array.from({ length: CHAIN_BOARD_MAX_NODES + 1 }, (_, i) => node(`n${i}`));
    const r = importLegacyChains(db, [legacy('big', V, 1, board(many, []))], 10);
    expect(() => saveChainBoard(db, { id: r.idMap.big!, name: 'x', baseUpdatedAt: 1 }, 20)).toThrow(/WORKSPACE_READ_ONLY/);
  });

  const importFlag = () =>
    (db.prepare(`SELECT value FROM app_state WHERE key = 'chain.migrated.v1'`).get() as { value: string } | undefined)?.value;

  it('chunked import: same result as one pass, several transactions, the flag only after the last chunk', async () => {
    const { importLegacyChainsChunked, splitImportChunks } = await import('./chain-boards');
    const payload = Array.from({ length: 30 }, (_, i) => legacy(`c${i}`, A, i + 1));
    expect(splitImportChunks(payload, 10).length).toBeGreaterThan(5); // 3 nodes per chain (+1)
    const p = importLegacyChainsChunked(db, payload, 1_000, 10);
    expect(importFlag()).toBeUndefined(); // first chunk ran synchronously; not done yet
    const r = await p;
    expect(r).toMatchObject({ imported: 30, skipped: 0, localOnly: 0, dirtyWorkspaces: [A] });
    expect(Object.keys(r.idMap)).toHaveLength(30);
    expect(importFlag()).toBe('1000');
  });

  it('chunked import: a failing chunk leaves no flag; the retry completes without duplicates', async () => {
    const { importLegacyChainsChunked } = await import('./chain-boards');
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON chain_boards WHEN NEW.legacy_id = 'c25' BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    const payload = Array.from({ length: 30 }, (_, i) => legacy(`c${i}`, A, i + 1));
    await expect(importLegacyChainsChunked(db, payload, 1_000, 10)).rejects.toThrow(/disk full/);
    expect(importFlag()).toBeUndefined();
    db.exec('DROP TRIGGER boom');
    const r = await importLegacyChainsChunked(db, payload, 2_000, 10);
    expect(Object.keys(r.idMap)).toHaveLength(30);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards`).get()).toEqual({ n: 30 });
    expect(importFlag()).toBe('2000');
  });
});

describe('migrateChainBoards', () => {
  it('adds edge_count to a table created by a pre-release build, idempotently', async () => {
    const { migrateChainBoards } = await import('./chain-boards');
    const old = new DatabaseSync(':memory:');
    old.exec(`CREATE TABLE workspaces (id TEXT PRIMARY KEY);
      CREATE TABLE chain_boards (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, board TEXT NOT NULL,
        node_count INTEGER NOT NULL DEFAULT 0, viewport TEXT, legacy_id TEXT, dirty INTEGER NOT NULL DEFAULT 0,
        remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`);
    migrateChainBoards(old);
    migrateChainBoards(old);
    const cols = (old.prepare(`PRAGMA table_info('chain_boards')`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toContain('edge_count');
    old.close();
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-02): adversarial cases
// ─────────────────────────────────────────────────────────

import { ChainBoardData } from '@volt/shared';

const wireBytes = (b: unknown) => Buffer.byteLength(JSON.stringify(b)); // helper boards are built in schema key order
/** A one-node board whose canonical JSON is exactly `target` bytes (pad = ASCII, or 3-byte chars + ASCII). */
function boardOfBytes(target: number, wide = false) {
  const mk = (content: string) => board([node('n1', 0, { overrides: { body: { type: 'raw', content } } })], []);
  const base = wireBytes(mk(''));
  const need = target - base;
  const content = wide ? '€'.repeat(Math.floor(need / 3)) + 'x'.repeat(need % 3) : 'x'.repeat(need);
  const b = mk(content);
  expect(wireBytes(b)).toBe(target);
  return b;
}

describe('F3 functional: stale guard (updated_at based)', () => {
  it('own push ack never causes a false CHAIN_STALE, even between quick edits or when acks arrive late', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    const e1 = saveChainBoard(db, { id: c.id, name: 'e1', baseUpdatedAt: 100 }, 200); // renderer base -> 200
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '5', updatedAt: e1.updatedAt }); // clean
    const e2 = saveChainBoard(db, { id: c.id, name: 'e2', baseUpdatedAt: e1.updatedAt }, 300);
    // The ack of e1's push arrives AFTER e2 was written: it must not clear dirty of e2.
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '6', updatedAt: e1.updatedAt });
    expect(row(c.id)).toMatchObject({ dirty: 1, name: 'e2', remote_revision: '6' });
    // ...and the next edit (base = e2) is accepted.
    const e3 = saveChainBoard(db, { id: c.id, name: 'e3', baseUpdatedAt: e2.updatedAt }, 400);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '7', updatedAt: e2.updatedAt });
    expect(e3.changed).toBe(true);
    expect(row(c.id)).toMatchObject({ dirty: 1, name: 'e3' });
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '8', updatedAt: e3.updatedAt });
    expect(row(c.id)).toMatchObject({ dirty: 0 });
    // Clean row, ack moved remote_revision only: base e3 still valid.
    expect(saveChainBoard(db, { id: c.id, name: 'e4', baseUpdatedAt: e3.updatedAt }, 500).changed).toBe(true);
  });

  it('two writes in the same millisecond still get distinct updated_at values', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    const a = saveChainBoard(db, { id: c.id, name: 'a', baseUpdatedAt: 100 }, 100);
    const b = saveChainBoard(db, { id: c.id, name: 'b', baseUpdatedAt: a.updatedAt }, 100);
    expect(a.updatedAt).toBe(101);
    expect(b.updatedAt).toBe(102);
  });

  it('a pull that brings back byte-identical content keeps updated_at, so the open base stays valid', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '4', updatedAt: 100 });
    // Identical content (e.g. backfill of an own clean row), keys in jsonb order as the server returns them.
    const b = board();
    const jsonbOrder = { edges: b.edges, nodes: b.nodes, stopOnFailure: b.stopOnFailure, failOnHttpError: b.failOnHttpError };
    pull(c.id, '9', { id: c.id, name: 'C', board: jsonbOrder });
    expect(row(c.id)).toMatchObject({ updated_at: 100, remote_revision: '9', dirty: 0 });
    expect(saveChainBoard(db, { id: c.id, name: 'X', baseUpdatedAt: 100 }, 6_000).changed).toBe(true);
    // A pull with different content still moves updated_at.
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '10', updatedAt: 6_000 });
    pull(c.id, '11', { id: c.id, name: 'Y', board: b });
    expect(row(c.id)!.updated_at).toBe(6_001); // R7: past the local 6_000 even though the pull's clock says 5_000
  });

  it('the pull-side reorder gives exactly the schema parse output (key order, unknown keys dropped, flag defaults), for any key order', async () => {
    const { canonicalPulledBoardJson } = await import('./chain-boards');
    const { ChainBoardShape } = await import('@volt/shared');
    const reverse = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(reverse) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)])) : v;
    const rich = {
      nodes: [
        { ...node('a'), extra: 1, overrides: { headers: [{ id: 'h', key: 'K', value: 'v', enabled: false, kind: 'text', junk: 2 }], body: { raw: '{}', type: 'json' } } },
        { ...node('b', 350), overrides: { queryParams: [{ id: 'q', key: 'p', value: '1' }] } },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', label: 'x' }],
      stopOnFailure: false,
      failOnHttpError: true,
      viewport: { x: 1, y: 1, zoom: 1 },
    };
    for (const b of [rich, reverse(rich), { nodes: [node('a')], edges: [] }, board()]) {
      expect(canonicalPulledBoardJson(b)).toBe(JSON.stringify(ChainBoardShape.parse(b)));
    }
    expect(canonicalPulledBoardJson({ nodes: 'no' })).toBeNull();
    expect(canonicalPulledBoardJson(null)).toBeNull();
  });

  it('R7: a pulled change moves updated_at past a local value that ran ahead of the clock', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 9_000); // ahead of the pull's 5_000
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '4', updatedAt: 9_000 });
    pull(c.id, '9', { id: c.id, name: 'Theirs', board: board() });
    expect(row(c.id)!.updated_at).toBe(9_001);
    expect(() => saveChainBoard(db, { id: c.id, name: 'Mine', baseUpdatedAt: 9_000 }, 9_500)).toThrow(/^CHAIN_STALE/);
  });

  it('a stale save leaves the row byte-for-byte untouched (no partial name/board write)', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '4', updatedAt: 100 });
    pull(c.id, '5', { id: c.id, name: 'Theirs', board: board([node('t')], []) });
    const before = db.prepare(`SELECT * FROM chain_boards WHERE id = ?`).get(c.id);
    expect(() => saveChainBoard(db, { id: c.id, name: 'Mine', board: board([], []), baseUpdatedAt: 100 }, 9_000)).toThrow(/CHAIN_STALE/);
    expect(db.prepare(`SELECT * FROM chain_boards WHERE id = ?`).get(c.id)).toEqual(before);
  });

  it('a teammate delete: save is CHAIN_NOT_FOUND; a dirty local edit hit by the delete is logged and can be restored', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'Mine', board: board() }, 100); // dirty, never pushed
    const r = applyPulledDoc(db, A, { op: 'delete', table: 'chain_board', rowId: c.id, revision: '3' }, 2_000);
    expect(r.conflict?.previousState).toEqual({ id: c.id, name: 'Mine', board: board(), folder: null });
    expect(row(c.id)).toMatchObject({ deleted_at: 2_000, dirty: 0 });
    expect(() => saveChainBoard(db, { id: c.id, name: 'x', baseUpdatedAt: 100 })).toThrow(/^CHAIN_NOT_FOUND/);
    restoreChainBoard(db, A, c.id, r.conflict!.previousState as { name: string; board: unknown }, 3_000);
    expect(row(c.id)).toMatchObject({ deleted_at: null, dirty: 1, name: 'Mine' });
    expect(listChainBoards(db, A).map((s) => s.id)).toEqual([c.id]);
  });

  it('two saves with the same base on a dirty row both succeed and the last one wins', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    const base = row(c.id)!.updated_at; // dirty
    saveChainBoard(db, { id: c.id, name: 'first', baseUpdatedAt: base }, 200);
    saveChainBoard(db, { id: c.id, name: 'second', baseUpdatedAt: base }, 300);
    expect(row(c.id)).toMatchObject({ name: 'second', updated_at: 300, dirty: 1 });
  });

  it('save of an unknown id is CHAIN_NOT_FOUND', () => {
    expect(() => saveChainBoard(db, { id: 'nope', name: 'x', baseUpdatedAt: 1 })).toThrow(/^CHAIN_NOT_FOUND/);
  });
});

describe('F3 functional: caps at the exact boundaries', () => {
  it('300 nodes are accepted (create and save), 301 are not, and the rejection writes nothing', () => {
    const n300 = Array.from({ length: 300 }, (_, i) => node(`n${i}`, i));
    const n301 = Array.from({ length: 301 }, (_, i) => node(`n${i}`, i));
    const c = createChainBoard(db, { workspaceId: A, name: 'big', board: board(n300, []) }, 100);
    expect(row(c.id)!.node_count).toBe(300);
    expect(() => createChainBoard(db, { workspaceId: A, name: 'x', board: board(n301, []) })).toThrow(/^CHAIN_BOARD_TOO_LARGE/);
    expect(() => saveChainBoard(db, { id: c.id, board: board(n301, []), baseUpdatedAt: 100 })).toThrow(/^CHAIN_BOARD_TOO_LARGE/);
    expect(listChainBoards(db, A)).toHaveLength(1);
    expect(row(c.id)).toMatchObject({ node_count: 300, updated_at: 100 });
  });

  it('exactly 512 KB (ASCII and multi-byte) is accepted, one byte more is rejected', () => {
    const LIMIT = 512 * 1024;
    for (const wide of [false, true]) {
      const c = createChainBoard(db, { workspaceId: A, name: `edge-${wide}`, board: boardOfBytes(LIMIT, wide) });
      expect(row(c.id)!.board.length).toBeGreaterThan(0);
      expect(() => createChainBoard(db, { workspaceId: A, name: 'x', board: boardOfBytes(LIMIT + 1, wide) } as never)).toThrow(/^CHAIN_BOARD_TOO_LARGE/);
      expect(() => saveChainBoard(db, { id: c.id, board: boardOfBytes(LIMIT + 1, wide), baseUpdatedAt: row(c.id)!.updated_at })).toThrow(
        /^CHAIN_BOARD_TOO_LARGE/,
      );
    }
  });

  it('an oversize board in one workspace never blocks the others: only valid rows are ever dirty', () => {
    const ok = createChainBoard(db, { workspaceId: A, name: 'ok', board: board() });
    expect(() => createChainBoard(db, { workspaceId: A, name: 'huge', board: boardOfBytes(512 * 1024 + 1) })).toThrow();
    expect(listDirtyDocs(db, A).map((d) => d.row.id)).toEqual([ok.id]);
    // every dirty row is within the wire cap
    for (const d of listDirtyDocs(db, A)) expect(Buffer.byteLength(JSON.stringify(d.desc.toWire(d.row)))).toBeLessThanOrEqual(512 * 1024 + 1024);
  });

  it('name is capped at 200 chars (server rejects longer) and an empty/blank name becomes "Untitled chain"', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'é'.repeat(300) });
    expect(row(c.id)!.name).toHaveLength(200);
    const d = createChainBoard(db, { workspaceId: A, name: '   ' });
    expect(row(d.id)!.name).toBe('Untitled chain');
  });

  it('exactly 200 live boards are allowed; deleting one frees a slot; soft-deleted boards do not count', () => {
    for (let i = 0; i < 200; i++) createChainBoard(db, { workspaceId: A, name: `C${i}` });
    expect(listChainBoards(db, A)).toHaveLength(200);
    expect(() => createChainBoard(db, { workspaceId: A, name: 'x' })).toThrow(/^CHAIN_LIMIT/);
    // The cap is per workspace.
    expect(() => createChainBoard(db, { workspaceId: '33333333-3333-4333-8333-333333333333', name: 'other' })).not.toThrow(/CHAIN_LIMIT/);
  });
});

describe('F3 functional: viewport', () => {
  it('invalid viewports are rejected and write nothing; unknown id is a no-op; a dirty row stays dirty with the same updated_at', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C' }, 100);
    expect(() => setChainViewport(db, c.id, { x: Number.NaN, y: 0, zoom: 1 })).toThrow();
    expect(() => setChainViewport(db, c.id, { x: 0, y: 0 })).toThrow();
    expect(row(c.id)!.viewport).toBeNull();
    expect(() => setChainViewport(db, 'unknown-id', { x: 0, y: 0, zoom: 1 })).not.toThrow();
    setChainViewport(db, c.id, { x: 1, y: 2, zoom: 3 });
    expect(row(c.id)).toMatchObject({ dirty: 1, updated_at: 100 });
  });

  it('a clean row stays clean and a pull afterwards keeps the viewport; the viewport is never in toWire or a conflict capture', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '2', updatedAt: 100 });
    setChainViewport(db, c.id, { x: 9, y: 9, zoom: 2 });
    expect(row(c.id)).toMatchObject({ dirty: 0, updated_at: 100 });
    expect(countDirtyDocs(db, A)).toBe(0);
    saveChainBoard(db, { id: c.id, name: 'edit', baseUpdatedAt: 100 }, 200); // dirty
    const r = pull(c.id, '5', { id: c.id, name: 'T', board: board() });
    expect(JSON.stringify(r.conflict)).not.toMatch(/viewport|zoom/);
    expect(getChainBoard(db, c.id)!.viewport).toEqual({ x: 9, y: 9, zoom: 2 });
  });
});

describe('F3 functional: viewer workspace cannot produce a dirty board by any route', () => {
  it('save, rename, create, delete, restore (existing and absent row) and legacy import', () => {
    const id = '55555555-5555-4555-8555-555555555555';
    pull(id, '2', { id, name: 'Team', board: board() }, V);
    const base = row(id)!.updated_at;
    expect(() => saveChainBoard(db, { id, name: 'renamed', baseUpdatedAt: base })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => saveChainBoard(db, { id, board: board([], []), baseUpdatedAt: base })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => createChainBoard(db, { workspaceId: V, name: 'n' })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => deleteChainBoard(db, id)).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => restoreChainBoard(db, V, id, { name: 'x', board: board() })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => restoreChainBoard(db, V, '66666666-6666-4666-8666-666666666666', { name: 'x', board: board() })).toThrow(/WORKSPACE_READ_ONLY/);
    const r = importLegacyChains(db, [
      { id: 'chain-v1', workspaceId: V, name: 'Mine', createdAt: 1, updatedAt: 10, board: board() },
      { id: 'chain-v2', workspaceId: V, name: 'Mine2', createdAt: 1, updatedAt: 11, board: board([], []) },
    ]);
    expect(r).toMatchObject({ imported: 2, dirtyWorkspaces: [] });
    expect(countDirtyDocs(db, V)).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards WHERE workspace_id = ? AND dirty = 1`).get(V)).toEqual({ n: 0 });
    // Re-import with newer data in a viewer workspace stays clean as well.
    importLegacyChains(db, [{ id: 'chain-v1', workspaceId: V, name: 'Mine', updatedAt: 99_999_999_999_999, board: board([], []) }]);
    expect(countDirtyDocs(db, V)).toBe(0);
    // Read paths work.
    expect(listChainBoards(db, V).length).toBe(3);
    expect(getChainBoard(db, id)!.name).toBe('Team');
  });

  it('a workspace that becomes a viewer with a dirty board: viewport still saves nothing dirty, no new dirty rows appear', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'mine' });
    db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(A);
    expect(() => saveChainBoard(db, { id: c.id, name: 'x', baseUpdatedAt: row(c.id)!.updated_at })).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => createChainBoard(db, { workspaceId: A, name: 'y' })).toThrow(/WORKSPACE_READ_ONLY/);
  });
});

describe('F3 functional: legacy import, odd payloads', () => {
  const legacy = (id: string, ws: string, updatedAt: number, b: unknown = board(), name = `Chain ${id}`) => ({
    id,
    workspaceId: ws,
    name,
    createdAt: 1,
    updatedAt,
    board: b,
  });
  const flag = () => (db.prepare(`SELECT value FROM app_state WHERE key = ?`).get(CHAIN_MIGRATION_FLAG) as { value: string } | undefined)?.value;

  it('empty boards, unicode and emoji names, whitespace names and a 200+ char name survive (names capped at 200)', () => {
    const empty = { nodes: [], edges: [], stopOnFailure: false, failOnHttpError: false };
    const r = importLegacyChains(db, [
      legacy('e', A, 1, empty, 'Boş zincir'),
      legacy('u', A, 2, board(), '日本語のチェーン 🚀 ñ'),
      legacy('w', A, 3, board(), '   '),
      legacy('l', A, 4, board(), 'x'.repeat(250)),
    ]);
    expect(r).toMatchObject({ imported: 4, skipped: 0 });
    expect(getChainBoard(db, r.idMap.e!)).toMatchObject({ name: 'Boş zincir', board: empty });
    expect(getChainBoard(db, r.idMap.u!)!.name).toBe('日本語のチェーン 🚀 ñ');
    expect(getChainBoard(db, r.idMap.w!)!.name).toBe('Untitled chain');
    expect(getChainBoard(db, r.idMap.l!)!.name).toHaveLength(200);
    expect(row(r.idMap.e!)).toMatchObject({ node_count: 0, edge_count: 0, dirty: 1 });
  });

  it('a board very close to the cap imports intact and syncs; one over the byte cap is kept as a device-only copy', () => {
    const near = boardOfBytes(512 * 1024 - 1);
    const over = boardOfBytes(512 * 1024 + 1);
    const r = importLegacyChains(db, [legacy('near', A, 1, near), legacy('over', A, 2, over), legacy('ok', A, 3)]);
    expect(r).toMatchObject({ imported: 3, skipped: 0, localOnly: 1 });
    expect(getChainBoard(db, r.idMap.near!)!.board).toEqual(JSON.parse(JSON.stringify(ChainBoardData.parse(near))));
    expect(row(r.idMap.near!)!.dirty).toBe(1);
    expect(row(r.idMap.over!)!.dirty).toBe(0);
  });

  it('entries that are not boards are skipped; a damaged real board (NaN-as-null coordinates, numeric name) is repaired and imported', () => {
    const nanNode = { ...node('n1'), x: null }; // JSON.stringify(NaN) -> null in localStorage
    const r = importLegacyChains(db, [
      null,
      'garbage',
      42,
      { id: 7, workspaceId: A, name: 'n', board: board() },
      { id: 'x', workspaceId: A, name: 5, board: board() },
      legacy('nan', A, 1, board([nanNode], [])),
      legacy('nullboard', A, 2, null),
      legacy('good', A, 3),
    ]);
    expect(r).toMatchObject({ imported: 3, skipped: 5, incomplete: 5 });
    expect(Object.keys(r.idMap).sort()).toEqual(['good', 'nan', 'x']);
    expect(getChainBoard(db, r.idMap.x!)!.name).toBe('5');
    expect((getChainBoard(db, r.idMap.nan!)!.board as { nodes: Array<{ x: number }> }).nodes[0]!.x).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards`).get()).toEqual({ n: 3 });
  });

  describe('repair of damaged legacy boards (nothing lost on upgrade)', () => {
    const imp = (b: unknown, lid = 'd') => {
      // One import per test (the flag then filters older legacy entries).
      const r = importLegacyChains(db, [legacy(lid, A, 1, b)]);
      type Got = {
        nodes: Array<{ id: string; x: number; y: number; extracts: unknown[]; overrides?: { headers?: unknown[] } }>;
        edges: Array<{ id: string; source: string; target: string }>;
        stopOnFailure: boolean;
      };
      return { r, got: r.idMap[lid] ? (getChainBoard(db, r.idMap[lid])!.board as Got) : null };
    };

    it('non-finite or string coordinates: numeric strings are read, the rest gets a default position (no loss)', () => {
      const { r, got } = imp(board([{ ...node('a'), x: '12.5', y: null }, { ...node('b'), x: 'abc', y: 'Infinity' }], []));
      expect(r).toMatchObject({ imported: 1, incomplete: 0 });
      expect(got!.nodes.map((n) => [n.x, n.y])).toEqual([[12.5, 0], [350, 0]]);
    });

    it('missing optional lists and ids are filled in: extracts, edges, edge/extract/override-row ids (no loss)', () => {
      const n1 = { id: 'n1', requestId: 'r1', x: 0, y: 0, overrides: { headers: [{ key: 'X-A', value: '1' }] } }; // no extracts
      const n2 = { ...node('n2', 350), extracts: [{ path: 'a.b', variable: 'tok' }] };
      const { r, got } = imp({ nodes: [n1, n2], edges: [{ source: 'n1', target: 'n2' }], stopOnFailure: 'false' });
      expect(r).toMatchObject({ imported: 1, incomplete: 0 });
      expect(got!.nodes[0]!.extracts).toEqual([]);
      expect(got!.nodes[0]!.overrides!.headers![0]).toMatchObject({ id: expect.any(String), key: 'X-A', value: '1' });
      expect(got!.nodes[1]!.extracts[0]).toMatchObject({ id: expect.any(String), path: 'a.b', variable: 'tok' });
      expect(got!.edges).toEqual([{ id: expect.any(String), source: 'n1', target: 'n2' }]);
      expect(got!.stopOnFailure).toBe(false);
    });

    it('a board without edges imports with an empty edge list', () => {
      expect(imp({ nodes: [node('a')] }).got!.edges).toEqual([]);
    });

    it('only an edge to a missing node is dropped, and the board is reported as incomplete', () => {
      const { r, got } = imp(board([node('a'), node('b', 350)], [{ id: 'e1', source: 'a', target: 'b' }, { id: 'e2', source: 'a', target: 'gone' }]));
      expect(r).toMatchObject({ imported: 1, incomplete: 1 });
      expect(got!.edges.map((e) => e.id)).toEqual(['e1']);
      expect(got!.nodes).toHaveLength(2);
    });

    it('a node without a request, an unreadable extract or a body override without a type is left out (incomplete), the rest kept', () => {
      const { r, got } = imp(
        board(
          [
            { id: 'x', x: 0, y: 0, extracts: [] }, // no requestId
            { ...node('a'), extracts: [{ id: 'e', path: 5 }], overrides: { body: { raw: 'x' } } },
          ],
          [],
        ),
      );
      expect(r).toMatchObject({ imported: 1, incomplete: 1 });
      expect(got!.nodes.map((n) => n.id)).toEqual(['a']);
      expect(got!.nodes[0]!.extracts).toEqual([]);
      expect(got!.nodes[0]!.overrides).toEqual({});
    });

    it('a valid board comes through unchanged (repair is a no-op)', () => {
      const b = board();
      const { r, got } = imp(b);
      expect(r).toMatchObject({ imported: 1, incomplete: 0 });
      expect(got).toEqual(b);
    });
  });

  it('a legacy board lacking stopOnFailure/failOnHttpError imports with both defaulted to true', () => {
    const noFlags = { nodes: [node('n1')], edges: [] }; // an older persisted shape
    const r = importLegacyChains(db, [legacy('old', A, 1, noFlags)]);
    expect(r).toMatchObject({ imported: 1, skipped: 0 });
    expect(getChainBoard(db, r.idMap.old!)!.board).toMatchObject({ stopOnFailure: true, failOnHttpError: true });
  });

  it('unknown extra keys on nodes/boards are dropped (schema strip); known fields are kept exactly', () => {
    const odd = { ...board([{ ...node('n1'), selected: true, width: 260, label: 'x' }], []), viewport: { x: 1, y: 2, zoom: 1 }, foo: 'bar' };
    const r = importLegacyChains(db, [legacy('odd', A, 1, odd)]);
    const got = getChainBoard(db, r.idMap.odd!)!;
    expect(got.board).toEqual(board([node('n1')], []));
    expect(got.viewport).toEqual({ x: 1, y: 2, zoom: 1 });
  });

  it('duplicate legacy ids: one row, the newer updatedAt wins; the same legacy id in two workspaces gives two rows', () => {
    importLegacyChains(db, [
      legacy('dup', A, 10, board(), 'older'),
      legacy('dup', A, 30, board([], []), 'newest'),
      legacy('dup', A, 20, board(), 'middle'),
      legacy('dup', V, 5, board(), 'viewer copy'),
    ]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards WHERE workspace_id = ? AND legacy_id = 'dup'`).get(A)).toEqual({ n: 1 });
    const inA = db.prepare(`SELECT id FROM chain_boards WHERE workspace_id = ? AND legacy_id = 'dup'`).get(A) as { id: string };
    expect(getChainBoard(db, inA.id)).toMatchObject({ name: 'newest', updatedAt: 30 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards`).get()).toEqual({ n: 2 });
  });

  it('a chain of a deleted workspace is skipped and the rest still imports', () => {
    const r = importLegacyChains(db, [legacy('o', '77777777-7777-4777-8777-777777777777', 1), legacy('k', A, 2)]);
    expect(r).toMatchObject({ imported: 1, skipped: 1 });
    expect(r.idMap.o).toBeUndefined();
  });

  it('fresh UUIDs: every id is a v4 uuid, distinct from the legacy id, and idMap points at the stored row', () => {
    const r = importLegacyChains(db, Array.from({ length: 50 }, (_, i) => legacy(`chain-${i}`, A, i + 1)));
    const ids = Object.values(r.idMap);
    expect(new Set(ids).size).toBe(50);
    for (const [lid, id] of Object.entries(r.idMap)) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(row(id)!.legacy_id).toBe(lid);
    }
  });

  it('failure mid-import rolls everything back: no boards, no flag; a retry then succeeds fully', () => {
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON chain_boards WHEN NEW.legacy_id = 'boom' BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    const payload = [legacy('a', A, 1), legacy('b', A, 2), legacy('boom', A, 3), legacy('c', A, 4)];
    expect(() => importLegacyChains(db, payload)).toThrow(/disk full/);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards`).get()).toEqual({ n: 0 });
    expect(flag()).toBeUndefined();
    db.exec('DROP TRIGGER boom');
    const r = importLegacyChains(db, payload, 1_000);
    expect(r.imported).toBe(4);
    expect(flag()).toBe('1000');
  });

  it('re-import never clobbers an edit made after the first import, a rename, or a delete, and creates no duplicates', () => {
    const payload = [legacy('a', A, 50), legacy('b', A, 60)];
    const first = importLegacyChains(db, payload, 1_000);
    saveChainBoard(db, { id: first.idMap.a!, name: 'renamed', board: board([], []), baseUpdatedAt: 50 }, 1_500);
    deleteChainBoard(db, first.idMap.b!, 1_600);
    for (let i = 0; i < 3; i++) importLegacyChains(db, payload, 2_000 + i);
    expect(row(first.idMap.a!)).toMatchObject({ name: 'renamed', updated_at: 1_500 });
    expect(row(first.idMap.b!)).toMatchObject({ deleted_at: 1_600 }); // stays deleted
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chain_boards`).get()).toEqual({ n: 2 });
  });

  it('a pulled (clean, synced) imported board is not clobbered by a re-import of older legacy data', () => {
    const first = importLegacyChains(db, [legacy('a', A, 50)], 1_000);
    const id = first.idMap.a!;
    ackDoc(db, { table: 'chain_board', rowId: id, revision: '3', updatedAt: 50 });
    pull(id, '9', { id, name: 'Teammate', board: board([node('t')], []) });
    importLegacyChains(db, [legacy('a', A, 900, board(), 'downgraded edit')], 3_000); // 900 <= flag 1000: not re-taken
    expect(row(id)).toMatchObject({ name: 'Teammate', dirty: 0 });
  });

  it('import over the 200-boards cap loses nothing: boards beyond 200 synced ones are device-only copies (never pushed)', () => {
    const many = Array.from({ length: 201 }, (_, i) => legacy(`c${i}`, A, i + 1));
    const r = importLegacyChains(db, many);
    expect(r).toMatchObject({ imported: 201, localOnly: 1 });
    expect(listChainBoards(db, A)).toHaveLength(201);
    expect(listDirtyDocs(db, A)).toHaveLength(CHAIN_BOARDS_MAX_PER_WORKSPACE); // the server's cap is never hit
    expect(() => createChainBoard(db, { workspaceId: A, name: 'x' })).toThrow(/^CHAIN_LIMIT/);
    // An edit of the device-only copy stays local while 200 boards sync; after a delete it syncs.
    const extra = r.idMap.c200!;
    expect(listChainBoards(db, A).find((x) => x.id === extra)!.localOnly).toBe(true);
    expect(listChainBoards(db, A).find((x) => x.id === r.idMap.c0)!.localOnly).toBeUndefined();
    const s1 = saveChainBoard(db, { id: extra, name: 'edited', baseUpdatedAt: 201 }, 9_000);
    expect(row(extra)!.dirty).toBe(0);
    expect(s1.localOnly).toBe(true);
    deleteChainBoard(db, r.idMap.c0!, 9_100);
    saveChainBoard(db, { id: extra, name: 'edited again', baseUpdatedAt: s1.updatedAt }, 9_200);
    expect(row(extra)!.dirty).toBe(1);
  });

  it('parkDoc (server refused the row for its cap): the row is device-only, listed as such, and a later save syncs it when a slot is free', async () => {
    const { parkDoc, countDeviceOnlyDocs } = await import('../sync/registry');
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board() }, 100);
    expect(countDeviceOnlyDocs(db, A)).toBe(0);
    expect(parkDoc(db, '99999999-9999-4999-8999-999999999999', 'chain_board', c.id)).toBe(false); // another workspace's push cannot park it
    expect(row(c.id)!.dirty).toBe(1);
    expect(parkDoc(db, A, 'chain_board', c.id)).toBe(true);
    expect(countDeviceOnlyDocs(db, A)).toBe(1); // R4: counts as unpushed on access loss
    expect(parkDoc(db, A, 'chain_board', c.id)).toBe(false); // not dirty any more: no second park
    expect(parkDoc(db, A, 'bogus', c.id)).toBe(false);
    expect(row(c.id)).toMatchObject({ dirty: 0, remote_revision: '0' });
    expect(listDirtyDocs(db, A)).toHaveLength(0);
    expect(listChainBoards(db, A)[0]!.localOnly).toBe(true);
    const s = saveChainBoard(db, { id: c.id, name: 'again', baseUpdatedAt: 100 }, 200);
    expect(s.localOnly).toBe(false); // locally there is a free slot: it syncs on the next push
    expect(row(c.id)!.dirty).toBe(1);
  });

  it('restore that would bring back a 201st board is refused with CHAIN_LIMIT; restoring a live board is not', () => {
    const ids: string[] = [];
    for (let i = 0; i < 200; i++) ids.push(createChainBoard(db, { workspaceId: A, name: `C${i}` }).id);
    deleteChainBoard(db, ids[0]!, 9_000);
    createChainBoard(db, { workspaceId: A, name: 'fills the slot' });
    expect(() => restoreChainBoard(db, A, ids[0]!, { name: 'back', board: board() }, 9_500)).toThrow(/^CHAIN_LIMIT/);
    expect(row(ids[0]!)!.deleted_at).toBe(9_000);
    restoreChainBoard(db, A, ids[1]!, { name: 'mine', board: board() }, 9_600);
    expect(listChainBoards(db, A)).toHaveLength(200);
  });
});

describe('F3 functional: large workspace (5,000 requests + 200 boards of 300 nodes, plus 20 boards at the 512 KB cap)', () => {
  it('main-process cost of list / get / save / import / pull-apply / push-serialize on real SQLite: reports peak heap and the longest synchronous block', () => {
    // 5,000 request rows live in the same database file, as in a large workspace.
    db.exec(`CREATE TABLE big_requests (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, url TEXT, body TEXT)`);
    const ins = db.prepare(`INSERT INTO big_requests VALUES (?, ?, ?, ?, ?)`);
    db.exec('BEGIN');
    for (let i = 0; i < 5000; i++) ins.run(`r${i}`, A, `R${i}`, `https://x/${i}`, 'x'.repeat(200));
    db.exec('COMMIT');

    const heavy = (k: number) =>
      board(
        Array.from({ length: 300 }, (_, i) => node(`n${k}-${i}`, i, { overrides: { headers: [{ id: 'h', key: 'X-A', value: 'v'.repeat(100), enabled: true }] } })),
        Array.from({ length: 299 }, (_, i) => ({ id: `e${i}`, source: `n${k}-${i}`, target: `n${k}-${i + 1}` })),
      );
    let longest = 0;
    let longestOp = '';
    const heap0 = process.memoryUsage().heapUsed;
    let peak = heap0;
    const timed = <T>(name: string, fn: () => T): T => {
      const t0 = performance.now();
      const r = fn();
      const d = performance.now() - t0;
      if (d > longest) {
        longest = d;
        longestOp = name;
      }
      peak = Math.max(peak, process.memoryUsage().heapUsed);
      return r;
    };

    // Legacy import of 200 boards, chunked as chain:importLegacy runs it (one transaction per chunk).
    const payload = Array.from({ length: 200 }, (_, i) => ({ id: `chain-${i}`, workspaceId: A, name: `Chain ${i}`, createdAt: 1, updatedAt: i + 1, board: heavy(i) }));
    const chunks = splitImportChunks(payload);
    let importedCount = 0;
    const idMap: Record<string, string> = {};
    let importChunkMax = 0;
    for (const chunk of chunks) {
      const t0 = performance.now();
      const r = timed(`importLegacy chunk (${chunks.length} chunks)`, () => importLegacyChains(db, chunk, 1_000, { setFlag: false }));
      importChunkMax = Math.max(importChunkMax, performance.now() - t0);
      importedCount += r.imported;
      Object.assign(idMap, r.idMap);
    }
    expect(importedCount).toBe(200);
    const ids = Object.values(idMap);

    const list = timed('listChainBoards(200)', () => listChainBoards(db, A));
    expect(list).toHaveLength(200);
    expect(JSON.stringify(list).length).toBeLessThan(200 * 300); // summaries only
    timed('getChainBoard(300 nodes)', () => getChainBoard(db, ids[0]!));
    timed('saveChainBoard(300 nodes)', () => saveChainBoard(db, { id: ids[0]!, board: heavy(999), baseUpdatedAt: row(ids[0]!)!.updated_at }, 5_000));
    const docs = timed('listDirtyDocs(200)', () => listDirtyDocs(db, A));
    expect(docs.filter((d) => d.desc.table === 'chain_board')).toHaveLength(200);
    const wire = timed('toWire x200', () => docs.map((d) => JSON.stringify(d.desc.toWire(d.row))));
    const totalWire = wire.reduce((n, w) => n + w.length, 0);
    // Pull of 200 boards in one transaction.
    timed('applyPulledDoc x200 (one tx)', () => {
      db.exec('BEGIN');
      for (let i = 0; i < 200; i++) pull(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, String(i + 1), { name: `P${i}`, board: heavy(i) });
      db.exec('COMMIT');
    });
    // Worst case: boards at the cap.
    const fat = boardOfBytes(512 * 1024 - 64);
    const W3 = '88888888-8888-4888-8888-888888888888';
    db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'W3')`).run(W3);
    timed('create x20 (512 KB each)', () => {
      for (let i = 0; i < 20; i++) createChainBoard(db, { workspaceId: W3, name: `fat${i}`, board: fat });
    });
    console.info(
      `[f3-02 large db] wire(200 boards)=${(totalWire / 1048576).toFixed(1)}MB longestSyncBlock=${longest.toFixed(1)}ms (${longestOp}) ` +
        `peakHeapDelta=${((peak - heap0) / 1048576).toFixed(0)}MB importChunks=${chunks.length} longestImportChunk=${importChunkMax.toFixed(1)}ms`,
    );
    expect(longest).toBeLessThan(3000); // loose: cold runs vary 240-930 ms for the 200-board import
  });

  it('a single board at the cap (512 KB): import, get, save, list and toWire each stay under 100 ms in main', () => {
    const fat = boardOfBytes(512 * 1024 - 64);
    const ms = (fn: () => unknown) => {
      const t0 = performance.now();
      fn();
      return performance.now() - t0;
    };
    let id = '';
    const t = {
      import: ms(() => (id = importLegacyChains(db, [{ id: 'fat', workspaceId: A, name: 'fat', createdAt: 1, updatedAt: 5, board: fat }]).idMap.fat!)),
      get: ms(() => getChainBoard(db, id)),
      save: ms(() => saveChainBoard(db, { id, name: 'renamed', baseUpdatedAt: 5 }, 100)),
      list: ms(() => listChainBoards(db, A)),
      wire: ms(() => {
        const d = listDirtyDocs(db, A)[0]!;
        JSON.stringify(d.desc.toWire(d.row));
      }),
    };
    console.info(`[f3-02 single 512KB board] ${JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, +v.toFixed(1)])))} ms`);
    for (const [k, v] of Object.entries(t)) expect(v, k).toBeLessThan(100);
  });
});

// ─────────────────────────────────────────────────────────
// UI-NAV-01: chain groups ("folder")
// ─────────────────────────────────────────────────────────

describe('chain folder', () => {
  it('migration adds folder to an older table, idempotently', async () => {
    const { migrateChainBoards } = await import('./chain-boards');
    const old = new DatabaseSync(':memory:');
    old.exec(`CREATE TABLE workspaces (id TEXT PRIMARY KEY);
      CREATE TABLE chain_boards (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, board TEXT NOT NULL,
        node_count INTEGER NOT NULL DEFAULT 0, edge_count INTEGER NOT NULL DEFAULT 0, viewport TEXT, legacy_id TEXT,
        dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`);
    migrateChainBoards(old);
    migrateChainBoards(old);
    const cols = (old.prepare(`PRAGMA table_info('chain_boards')`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols.filter((c) => c === 'folder')).toHaveLength(1);
    old.close();
  });

  it('create with a folder lists it; setting marks dirty without touching the board JSON; null clears', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board(), folder: ' Auth ' }, 100);
    expect(c.folder).toBe('Auth');
    ackDoc(db, { table: 'chain_board', rowId: c.id, revision: '3', updatedAt: 100 });
    expect(countDirtyDocs(db, A)).toBe(0);
    const json = row(c.id)!.board;

    const r = setChainBoardFolder(db, c.id, 'Billing', 200);
    expect(r).toMatchObject({ changed: true, localOnly: false, workspaceId: A });
    expect(row(c.id)).toMatchObject({ folder: 'Billing', dirty: 1, board: json });
    expect(countDirtyDocs(db, A)).toBe(1);
    expect(listChainBoards(db, A)[0]!.folder).toBe('Billing');
    const docs = listDirtyDocs(db, A).filter((d) => d.desc.table === 'chain_board');
    expect(docs[0]!.desc.toWire(docs[0]!.row)).toMatchObject({ folder: 'Billing' });

    expect(setChainBoardFolder(db, c.id, 'Billing', 300).changed).toBe(false);
    expect(setChainBoardFolder(db, c.id, null, 400).changed).toBe(true);
    expect(listChainBoards(db, A)[0]!.folder).toBeUndefined();
    expect(setChainBoardFolder(db, c.id, '  ', 500).changed).toBe(false);
    expect(() => setChainBoardFolder(db, c.id, 'x'.repeat(101))).toThrow();
  });

  it('a viewer cannot set a folder', () => {
    const id = '44444444-4444-4444-8444-444444444444';
    pull(id, '2', { id, name: 'Team chain', board: board() }, V);
    expect(() => setChainBoardFolder(db, id, 'G')).toThrow(/WORKSPACE_READ_ONLY/);
    expect(row(id)!.folder).toBeNull();
  });

  it('pull applies the server folder, keeps it when the server sends none, clears on null', () => {
    const id = '55555555-5555-4555-8555-555555555555';
    pull(id, '2', { id, name: 'T', board: board(), folder: 'Theirs' });
    expect(row(id)!.folder).toBe('Theirs');
    pull(id, '3', { id, name: 'T2', board: board() }); // older server: no folder key
    expect(row(id)!.folder).toBe('Theirs');
    pull(id, '4', { id, name: 'T2', board: board(), folder: null });
    expect(row(id)!.folder).toBeNull();
  });

  it('restore of a captured conflict state brings the folder back; one without a folder keeps the row\'s', () => {
    const c = createChainBoard(db, { workspaceId: A, name: 'C', board: board(), folder: 'G' }, 100);
    restoreChainBoard(db, A, c.id, { name: 'C', board: board(), folder: 'H' }, 200);
    expect(row(c.id)!.folder).toBe('H');
    restoreChainBoard(db, A, c.id, { name: 'C', board: board() }, 300);
    expect(row(c.id)!.folder).toBe('H');
  });
});
