// F3-01: per-workspace globals on a real SQLite (node:sqlite; better-sqlite3
// is built for Electron's ABI). Same DDL, triggers and SQL as the app.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  GLOBALS_MIGRATION_FLAG,
  GLOBALS_TOO_LARGE,
  WORKSPACE_GLOBALS_DDL,
  effectiveGlobals,
  globalsView,
  migrateLegacyGlobals,
  readWorkspaceGlobals,
  saveWorkspaceGlobals,
  setLocalGlobal,
} from './globals';
import { CHAIN_BOARDS_DDL } from './chain-boards';
import { READ_ONLY_ERROR, migrateWorkspaceRole } from './readonly';
import { VARIABLE_LOCAL_DDL, type LocalSqlDb } from './variable-local';
import { applyPulledDoc } from '../sync/registry';
// The CLI's reader must agree with the app (same rows, same rules).
import { readWorkspaceGlobals as cliReadGlobals } from '../../../../cli/src/local-values';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface Db extends LocalSqlDb {
  close(): void;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const V = '33333333-3333-4333-8333-333333333333';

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
  db.exec(CHAIN_BOARDS_DDL); // F3-02: registry table
  migrateWorkspaceRole(db);
  db.exec(VARIABLE_LOCAL_DDL);
  db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'A'), (?, 'B'), (?, 'V')`).run(A, B, V);
  db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(V);
});
afterEach(() => db.close());

const row = (ws: string) =>
  db.prepare(`SELECT variables, dirty, remote_revision FROM workspace_globals WHERE id = ?`).get(ws) as
    | { variables: string; dirty: number; remote_revision: string }
    | undefined;
const localRows = () =>
  db.prepare(`SELECT scope, scope_id, key, value FROM variable_local_values ORDER BY scope_id, key`).all();
const appState = () => db.prepare(`SELECT key, value FROM app_state ORDER BY key`).all();

describe('migrateLegacyGlobals (flag migrate.globals.workspace.v1)', () => {
  beforeEach(() => {
    const put = db.prepare(`INSERT INTO app_state (key, value) VALUES (?, ?)`);
    put.run('globals.token', JSON.stringify('abc'));
    put.run('globals.count', JSON.stringify(5));
    put.run('globals.obj', JSON.stringify({ a: 1 }));
    put.run('globals.none', 'null'); // never resolved before: skipped
    put.run('globals.raw', 'not json');
    put.run('oauth.x', '{}');
  });

  it('copies every legacy global as a device-local value of every workspace, nothing shared or dirty', () => {
    const before = appState();
    expect(migrateLegacyGlobals(db, 7)).toBe(12); // 4 values x 3 workspaces
    for (const ws of [A, B, V]) {
      expect(effectiveGlobals(readWorkspaceGlobals(db, ws))).toEqual({
        token: 'abc',
        count: '5',
        obj: '{"a":1}',
        raw: 'not json',
      });
    }
    // Same text {{name}} substitution produced from app_state before.
    expect(db.prepare(`SELECT COUNT(*) AS n FROM workspace_globals`).get()).toEqual({ n: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM workspaces WHERE dirty = 1`).get()).toEqual({ n: 0 });
    // app_state is left in place for a downgraded build; only the flag is added.
    expect(appState()).toEqual([...before, { key: GLOBALS_MIGRATION_FLAG, value: '7' }].sort((x, y) =>
      (x as { key: string }).key.localeCompare((y as { key: string }).key),
    ));
    // The flag is not itself read as a legacy global.
    expect(GLOBALS_MIGRATION_FLAG.startsWith('globals.')).toBe(false);
  });

  it('running it twice changes nothing; a value changed since is not overwritten', () => {
    migrateLegacyGlobals(db, 7);
    setLocalGlobal(db, A, 'token', 'refreshed');
    const after = localRows();
    expect(migrateLegacyGlobals(db, 8)).toBe(0);
    expect(localRows()).toEqual(after);
    // Even with the flag gone, INSERT OR IGNORE keeps existing values.
    db.prepare(`DELETE FROM app_state WHERE key = ?`).run(GLOBALS_MIGRATION_FLAG);
    expect(migrateLegacyGlobals(db, 9)).toBe(0);
    expect(localRows()).toEqual(after);
  });

  it('with legacy globals but no workspace yet, retries on the next start', () => {
    db.exec(`DELETE FROM workspaces`);
    expect(migrateLegacyGlobals(db)).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM app_state WHERE key = ?`).get(GLOBALS_MIGRATION_FLAG)).toEqual({ n: 0 });
  });
});

describe('per-workspace values', () => {
  it('the same name carries independent values in two workspaces', () => {
    setLocalGlobal(db, A, 'host', 'a.test');
    setLocalGlobal(db, B, 'host', 'b.test');
    saveWorkspaceGlobals(db, A, [{ key: 'region', value: 'eu' }]);
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ host: 'a.test', region: 'eu' });
    expect(effectiveGlobals(readWorkspaceGlobals(db, B))).toEqual({ host: 'b.test' });
  });

  it('a disabled shared key does not resolve, even with a local value', () => {
    saveWorkspaceGlobals(db, A, [
      { key: 'token', value: 'shared', enabled: false },
      { key: 'host', value: 'h.test' },
    ]);
    setLocalGlobal(db, A, 'token', 'mine');
    setLocalGlobal(db, A, 'host', 'mine.test');
    setLocalGlobal(db, A, 'scratch', '1');
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ host: 'mine.test', scratch: '1' });
    // Re-enabling the shared key brings this device's value back.
    saveWorkspaceGlobals(db, A, [{ key: 'token', value: 'shared' }]);
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toMatchObject({ token: 'mine' });
  });

  it('effective = shared (enabled) overlaid by local keys; view splits shared and device-only', () => {
    saveWorkspaceGlobals(db, A, [
      { key: 'host', value: 'shared.test' },
      { key: 'off', value: 'x', enabled: false },
    ]);
    setLocalGlobal(db, A, 'host', 'mine.test');
    setLocalGlobal(db, A, 'scratch', '1');
    const st = readWorkspaceGlobals(db, A);
    expect(effectiveGlobals(st)).toEqual({ host: 'mine.test', scratch: '1' });
    expect(globalsView(st)).toEqual({
      variables: [
        { key: 'host', value: 'shared.test', localValue: 'mine.test' },
        { key: 'off', value: 'x', enabled: false, localValue: null },
      ],
      localOnly: [{ key: 'scratch', value: '1' }],
    });
  });
});

describe('saveWorkspaceGlobals (explicit edit in GlobalsModal)', () => {
  it('a secret value stays local; the shared row gets "" and dirty = 1', () => {
    expect(saveWorkspaceGlobals(db, A, [{ key: 'token', value: 'S3CRET', secret: true }], 5)).toBe('shared');
    const r = row(A)!;
    expect(r.dirty).toBe(1);
    expect(r.remote_revision).toBe('0');
    expect(r.variables).not.toContain('S3CRET');
    expect(JSON.parse(r.variables)).toEqual([{ key: 'token', value: '', secret: true }]);
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ token: 'S3CRET' });
  });

  it('only this device values changed: no row write; unchanged save is a no-op; local-only keys survive', () => {
    saveWorkspaceGlobals(db, A, [{ key: 'token', value: '', secret: true }]);
    db.prepare(`UPDATE workspace_globals SET dirty = 0, remote_revision = '4'`).run();
    setLocalGlobal(db, A, 'scratch', 'keep');
    expect(saveWorkspaceGlobals(db, A, [{ key: 'token', value: '', secret: true, localValue: 'mine' }])).toBe('local');
    expect(row(A)).toMatchObject({ dirty: 0, remote_revision: '4' });
    expect(saveWorkspaceGlobals(db, A, [{ key: 'token', value: '', secret: true, localValue: 'mine' }])).toBe('none');
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ token: 'mine', scratch: 'keep' });
  });

  it('caps: more than 500 variables or 256 KB is refused before anything is written', () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    expect(() => saveWorkspaceGlobals(db, A, many)).toThrow(GLOBALS_TOO_LARGE);
    const big = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, value: 'x'.repeat(9_000) }));
    expect(() => saveWorkspaceGlobals(db, A, big)).toThrow(GLOBALS_TOO_LARGE);
    expect(row(A)).toBeUndefined();
    expect(localRows()).toEqual([]);
  });
});

describe('script writes and viewers', () => {
  it('a script write touches only the local table and never marks the row dirty', () => {
    // A clean, pulled row.
    db.prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, '[{"key":"host","value":"shared"}]', 0, '9', 1, 1)`,
    ).run(A, A);
    setLocalGlobal(db, A, 'host', 'from-script');
    setLocalGlobal(db, A, 'newKey', 'v');
    expect(row(A)).toEqual({ variables: '[{"key":"host","value":"shared"}]', dirty: 0, remote_revision: '9' });
    expect(db.prepare(`SELECT updated_at FROM workspace_globals WHERE id = ?`).get(A)).toEqual({ updated_at: 1 });
    setLocalGlobal(db, A, 'newKey', null);
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ host: 'from-script' });
  });

  it('viewer: cannot create or change the shared row (trigger), nothing is left behind', () => {
    expect(() => saveWorkspaceGlobals(db, V, [{ key: 'k', value: 'v' }])).toThrow(READ_ONLY_ERROR);
    expect(row(V)).toBeUndefined();
    expect(() =>
      db
        .prepare(
          `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, created_at, updated_at) VALUES (?, ?, '[]', 1, 1, 1)`,
        )
        .run(V, V),
    ).toThrow(READ_ONLY_ERROR);
    // A pulled row (dirty = 0) is allowed; editing it is not, deleting it is not.
    db.prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, '[{"key":"token","value":"","secret":true}]', 0, '3', 1, 1)`,
    ).run(V, V);
    expect(() => saveWorkspaceGlobals(db, V, [])).toThrow(READ_ONLY_ERROR);
    expect(() => db.prepare(`UPDATE workspace_globals SET deleted_at = 1, dirty = 1 WHERE id = ?`).run(V)).toThrow(
      READ_ONLY_ERROR,
    );
    // A secret with a local value in the failed save was rolled back too.
    expect(() =>
      saveWorkspaceGlobals(db, V, [
        { key: 'token', value: '', secret: true, localValue: 'x' },
        { key: 'added', value: '1' },
      ]),
    ).toThrow(READ_ONLY_ERROR);
    expect(localRows()).toEqual([]);
    expect(row(V)).toMatchObject({ dirty: 0 });
  });

  it('viewer: "Set your value" and script writes still work (local only)', () => {
    db.prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, '[{"key":"token","value":"","secret":true}]', 0, '3', 1, 1)`,
    ).run(V, V);
    expect(saveWorkspaceGlobals(db, V, [{ key: 'token', value: '', secret: true, localValue: 'mine' }])).toBe('local');
    setLocalGlobal(db, V, 'extracted', '42');
    expect(effectiveGlobals(readWorkspaceGlobals(db, V))).toEqual({ token: 'mine', extracted: '42' });
    expect(row(V)).toMatchObject({ dirty: 0, remote_revision: '3' });
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-01)
// ─────────────────────────────────────────────────────────
describe('migration: odd keys, later workspaces, atomicity, CLI parity', () => {
  const put = (k: string, v: unknown) =>
    db.prepare(`INSERT INTO app_state (key, value) VALUES (?, ?)`).run(`globals.${k}`, JSON.stringify(v));

  it('keys with dots, unicode, spaces, LIKE wildcards and a literal "globals." prefix survive; an empty key is skipped', () => {
    const keys = ['a.b.c', 'ünï-çødé', '日本語', 'with space', '100%_done', 'globals.inner', 'globals.', "quote'\"x", 'UPPER'];
    for (const k of keys) put(k, `v:${k}`);
    db.prepare(`INSERT INTO app_state (key, value) VALUES ('globals.', '"empty-key"')`).run(); // key "globals." (empty name)
    migrateLegacyGlobals(db, 1);
    const got = effectiveGlobals(readWorkspaceGlobals(db, A));
    for (const k of keys) if (k !== 'globals.') expect(got[k]).toBe(`v:${k}`);
    expect(Object.keys(got)).not.toContain('');
    // app_state untouched: every legacy row is still there
    const legacy = (db.prepare(`SELECT COUNT(*) AS n FROM app_state WHERE key LIKE 'globals.%'`).get() as { n: number }).n;
    expect(legacy).toBeGreaterThanOrEqual(keys.length);
    // every workspace, including the viewer one, got the same set
    expect(effectiveGlobals(readWorkspaceGlobals(db, V))).toEqual(got);
    expect(effectiveGlobals(readWorkspaceGlobals(db, B))).toEqual(got);
  });

  it('a workspace created after the migration starts empty; a second run still changes nothing', () => {
    put('token', 'abc');
    expect(migrateLegacyGlobals(db, 1)).toBe(3);
    const C = '44444444-4444-4444-8444-444444444444';
    db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'C')`).run(C);
    const snapshot = JSON.stringify([localRows(), appState()]);
    expect(migrateLegacyGlobals(db, 2)).toBe(0);
    expect(JSON.stringify([localRows(), appState()])).toBe(snapshot);
    expect(effectiveGlobals(readWorkspaceGlobals(db, C))).toEqual({});
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ token: 'abc' });
  });

  it('nothing is queued or uploaded: no workspace_globals row, no dirty flag on any synced table, no shared key name', () => {
    put('secretish', 'tok-123');
    migrateLegacyGlobals(db, 1);
    for (const t of ['workspace_globals', 'collections', 'api_requests', 'environments']) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE dirty = 1`).get()).toEqual({ n: 0 });
    }
    expect(db.prepare(`SELECT COUNT(*) AS n FROM workspace_globals`).get()).toEqual({ n: 0 });
  });

  it('is atomic: a failure mid-way leaves no partial copy and no flag, so the next start retries', () => {
    put('a', 1);
    put('b', 2);
    // Make the second INSERT fail: a trigger that aborts on key b.
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON variable_local_values WHEN NEW.key = 'b'
             BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect(() => migrateLegacyGlobals(db, 1)).toThrow(/boom/);
    expect(localRows()).toEqual([]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM app_state WHERE key = ?`).get(GLOBALS_MIGRATION_FLAG)).toEqual({ n: 0 });
    db.exec(`DROP TRIGGER boom`);
    expect(migrateLegacyGlobals(db, 2)).toBe(6);
  });

  it('CLI reads the migrated values exactly as the legacy app_state listing did (as text)', () => {
    put('token', 'abc');
    put('n', 5);
    put('flag', true);
    put('obj', { a: [1, 2] });
    migrateLegacyGlobals(db, 1);
    const legacy: Record<string, string> = {};
    for (const r of db.prepare(`SELECT key, value FROM app_state WHERE key LIKE 'globals.%'`).all() as Array<{ key: string; value: string }>) {
      const v = JSON.parse(r.value) as unknown;
      legacy[r.key.slice(8)] = typeof v === 'string' ? v : JSON.stringify(v);
    }
    expect(cliReadGlobals(db as never, A)).toEqual(legacy);
    expect(cliReadGlobals(db as never, B)).toEqual(legacy);
  });
});

describe('app and CLI agree on effective globals', () => {
  it('same rows -> same result, incl. disabled-with-local, duplicate keys, soft-deleted row, local-only key', () => {
    const cases: Array<{ vars: unknown[]; deleted?: boolean }> = [
      { vars: [{ key: 'a', value: '1', enabled: false }, { key: 'b', value: '2' }] },
      { vars: [{ key: 'a', value: '1' }, { key: 'a', value: '2', enabled: false }] },
      { vars: [{ key: 'a', value: '1', enabled: false }, { key: 'a', value: '2' }] },
      { vars: [{ key: 'a', value: '1' }], deleted: true },
      { vars: [{ key: 's', value: '', secret: true }] },
    ];
    for (const c of cases) {
      db.exec(`DELETE FROM workspace_globals; DELETE FROM variable_local_values`);
      db.prepare(
        `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, '1', ?, 1, 1)`,
      ).run(A, A, JSON.stringify(c.vars), c.deleted ? 5 : null);
      for (const k of ['a', 's', 'extra']) setLocalGlobal(db, A, k, `L-${k}`);
      expect(cliReadGlobals(db as never, A)).toEqual(effectiveGlobals(readWorkspaceGlobals(db, A)));
    }
  });
});

describe('conflict state can be restored', () => {
  it('a pull over a dirty row -> restoring previousState re-queues exactly the lost list; local secrets are not touched', () => {
    saveWorkspaceGlobals(db, A, [{ key: 'mine', value: '1' }, { key: 'tok', value: 'LOCAL-SECRET', secret: true }], 5);
    const r = applyPulledDoc(
      db,
      A,
      { op: 'upsert', table: 'globals', rowId: A, revision: '9', data: { id: A, variables: [{ key: 'theirs', value: '2' }] } },
      6,
    );
    expect(r.conflict).not.toBeNull();
    expect(row(A)).toMatchObject({ dirty: 0, remote_revision: '9' });
    // handlers.ts conflict:restore -> saveGlobals(rowId, previousState.variables)
    const prev = (r.conflict!.previousState as { variables: unknown[] }).variables;
    expect(saveWorkspaceGlobals(db, A, prev, 7)).toBe('shared');
    expect(row(A)).toMatchObject({ dirty: 1, remote_revision: '9' });
    expect(JSON.parse(row(A)!.variables)).toEqual([{ key: 'mine', value: '1' }, { key: 'tok', value: '', secret: true }]);
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ mine: '1', tok: 'LOCAL-SECRET' });
    // restoring twice is a no-op
    expect(saveWorkspaceGlobals(db, A, prev, 8)).toBe('none');
  });

  it('restoring in a workspace that became view-only is refused with the read-only error', () => {
    db.prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, '[]', 0, '3', 1, 1)`,
    ).run(V, V);
    expect(() => saveWorkspaceGlobals(db, V, [{ key: 'k', value: 'v' }])).toThrow(READ_ONLY_ERROR);
  });
});

describe('pull of a secret flip keeps this device value', () => {
  it('key becomes secret remotely: plain local JSON value is copied to the device table, not lost', () => {
    db.prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, '[{"key":"api","value":"plain-shared"}]', 0, '2', 1, 1)`,
    ).run(A, A);
    applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '3',
      data: { id: A, variables: [{ key: 'api', value: '', secret: true }] },
    });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ api: 'plain-shared' });
    // a following pull of the blanked secret does not wipe it either
    applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '4',
      data: { id: A, variables: [{ key: 'api', value: '', secret: true }, { key: 'x', value: '1' }] },
    });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ api: 'plain-shared', x: '1' });
  });
});
