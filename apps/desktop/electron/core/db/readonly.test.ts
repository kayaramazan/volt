import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  READ_ONLY_ERROR,
  PLAN_READ_ONLY_MESSAGE,
  VIEWER_READ_ONLY_MESSAGE,
  WorkspaceReadOnlyError,
  discardLocalChangesTx,
  isPlanReadOnlyError,
  readOnlyErrorFrom,
  ignoreReadOnly,
  isReadOnlyError,
  migrateWorkspaceRole,
  normalizeRole,
  type ReadOnlyDb,
} from './readonly';
import { WORKSPACE_GLOBALS_DDL } from './globals';
import { CHAIN_BOARDS_DDL } from './chain-boards';

// better-sqlite3 is built for Electron's ABI, so tests use Node's built-in
// SQLite with the same columns the triggers read (see history-body.test.ts).
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const fs = builtin<typeof import('node:fs')>('node:fs');
const os = builtin<typeof import('node:os')>('node:os');
const path = builtin<typeof import('node:path')>('node:path');
interface TestDb {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => TestDb }>('node:sqlite');
// Same surface the migration uses in the app (better-sqlite3).
const asDb = (d: TestDb): ReadOnlyDb => d;

let dir: string;
let db: InstanceType<typeof DatabaseSync>;

const VIEWER = '11111111-1111-4111-8111-111111111111';
const EDITOR = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-readonly-'));
  db = new DatabaseSync(path.join(dir, 'volt.db'));
  // Pre-F1-02 shape: no role column yet.
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      remote_revision TEXT NOT NULL DEFAULT '0', dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER);
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER);
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER);
    CREATE TABLE history_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
      dirty INTEGER NOT NULL DEFAULT 0);
    INSERT INTO workspaces (id, name) VALUES ('${VIEWER}', 'V'), ('${EDITOR}', 'E');
  `);
  db.exec(WORKSPACE_GLOBALS_DDL); // F3-00: registry tables get triggers too
  db.exec(CHAIN_BOARDS_DDL); // F3-02: registry table
  migrateWorkspaceRole(asDb(db));
  db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(VIEWER);
  db.prepare(`UPDATE workspaces SET role = 'EDITOR' WHERE id = ?`).run(EDITOR);
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const TABLES = ['collections', 'api_requests', 'environments'] as const;
const insert = (table: string, id: string, ws: string, dirty: 0 | 1, rev = '0') =>
  db.prepare(`INSERT INTO ${table} (id, workspace_id, name, dirty, remote_revision) VALUES (?, ?, 'x', ?, ?)`).run(id, ws, dirty, rev);
const count = (table: string, ws: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ?`).get(ws) as { n: number }).n;

describe('migrateWorkspaceRole', () => {
  it('adds role (default OWNER) and the trg_readonly triggers (legacy three + registry), idempotently', () => {
    migrateWorkspaceRole(asDb(db)); // second run is a no-op
    const triggers = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_readonly_%' ORDER BY name`)
      .all() as Array<{ name: string }>;
    expect(triggers.map((t) => t.name)).toEqual([
      'trg_readonly_api_requests_insert',
      'trg_readonly_api_requests_update',
      'trg_readonly_chain_boards_insert',
      'trg_readonly_chain_boards_update',
      'trg_readonly_collections_insert',
      'trg_readonly_collections_update',
      'trg_readonly_environments_insert',
      'trg_readonly_environments_update',
      'trg_readonly_workspace_globals_insert',
      'trg_readonly_workspace_globals_update',
    ]);
    db.prepare(`INSERT INTO workspaces (id, name) VALUES ('w3', 'local')`).run();
    expect((db.prepare(`SELECT role FROM workspaces WHERE id = 'w3'`).get() as { role: string }).role).toBe('OWNER');
  });
});

describe('trg_readonly_<table>', () => {
  it.each(TABLES)('blocks dirty inserts and edits in a viewer workspace (%s)', (table) => {
    expect(() => insert(table, 'n1', VIEWER, 1)).toThrow(READ_ONLY_ERROR);
    expect(count(table, VIEWER)).toBe(0);

    insert(table, 'p1', VIEWER, 0, '5'); // pulled row
    expect(() => db.prepare(`UPDATE ${table} SET name = 'edited', dirty = 1 WHERE id = 'p1'`).run()).toThrow(READ_ONLY_ERROR);
    // soft delete is a dirty write too
    expect(() => db.prepare(`UPDATE ${table} SET deleted_at = 1, dirty = 1 WHERE id = 'p1'`).run()).toThrow(READ_ONLY_ERROR);
    expect(db.prepare(`SELECT name, dirty, deleted_at FROM ${table} WHERE id = 'p1'`).get()).toMatchObject({
      name: 'x',
      dirty: 0,
      deleted_at: null,
    });
  });

  it.each(TABLES)('allows pulls (dirty = 0), hard deletes and editor writes (%s)', (table) => {
    insert(table, 'p1', VIEWER, 0, '5');
    db.prepare(`UPDATE ${table} SET name = 'from server', dirty = 0, remote_revision = '6' WHERE id = 'p1'`).run();
    db.prepare(`DELETE FROM ${table} WHERE id = 'p1'`).run();
    expect(count(table, VIEWER)).toBe(0);

    insert(table, 'e1', EDITOR, 1);
    db.prepare(`UPDATE ${table} SET name = 'edited', dirty = 1 WHERE id = 'e1'`).run();
    expect(count(table, EDITOR)).toBe(1);
  });

  it('allows history writes in a viewer workspace', () => {
    db.prepare(`INSERT INTO history_entries (id, workspace_id, dirty) VALUES ('h1', ?, 1)`).run(VIEWER);
    expect(count('history_entries', VIEWER)).toBe(1);
  });

  it('a rejected write inside a transaction leaves nothing behind (imports)', () => {
    db.exec('BEGIN');
    try {
      db.prepare(`INSERT INTO collections (id, workspace_id, name, dirty) VALUES ('c', ?, 'x', 0)`).run(VIEWER);
      insert('api_requests', 'r', VIEWER, 1);
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
    }
    expect(count('collections', VIEWER) + count('api_requests', VIEWER)).toBe(0);
  });

  it('a promoted viewer can write again', () => {
    db.prepare(`UPDATE workspaces SET role = 'EDITOR' WHERE id = ?`).run(VIEWER);
    insert('collections', 'n1', VIEWER, 1);
    expect(count('collections', VIEWER)).toBe(1);
  });
});

describe('discardLocalChangesTx', () => {
  it('hard-deletes never-synced rows, clears dirty on the rest and resets the revision', () => {
    db.prepare(`UPDATE workspaces SET role = 'EDITOR', dirty = 1, remote_revision = '9' WHERE id = ?`).run(VIEWER);
    insert('collections', 'new-col', VIEWER, 1, '0');
    insert('api_requests', 'edited-req', VIEWER, 1, '7');
    insert('environments', 'clean-env', VIEWER, 0, '3');
    db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(VIEWER);

    expect(discardLocalChangesTx(asDb(db), VIEWER)).toBe(2);

    expect(count('collections', VIEWER)).toBe(0);
    expect(db.prepare(`SELECT dirty FROM api_requests WHERE id = 'edited-req'`).get()).toMatchObject({ dirty: 0 });
    expect(count('environments', VIEWER)).toBe(1);
    expect(db.prepare(`SELECT dirty, remote_revision FROM workspaces WHERE id = ?`).get(VIEWER)).toMatchObject({
      dirty: 0,
      remote_revision: '0',
    });
  });
});

describe('helpers', () => {
  it('isReadOnlyError matches trigger and IPC-wrapped messages', () => {
    expect(isReadOnlyError(new Error('WORKSPACE_READ_ONLY'))).toBe(true);
    expect(isReadOnlyError(new Error("Error invoking remote method 'x': Error: WORKSPACE_READ_ONLY: View-only"))).toBe(true);
    expect(isReadOnlyError(new Error('FOREIGN KEY constraint failed'))).toBe(false);
    expect(isReadOnlyError(undefined)).toBe(false);
  });

  it('ignoreReadOnly swallows only read-only errors', () => {
    expect(ignoreReadOnly(() => { throw new Error(READ_ONLY_ERROR); })).toBeUndefined();
    expect(() => ignoreReadOnly(() => { throw new Error('boom'); })).toThrow('boom');
    expect(ignoreReadOnly(() => 3)).toBe(3);
  });

  it('normalizeRole keeps the stored role when the server sends none', () => {
    expect(normalizeRole(undefined)).toBeUndefined();
    expect(normalizeRole(null)).toBe('OWNER');
    expect(normalizeRole('VIEWER')).toBe('VIEWER');
    expect(normalizeRole('EDITOR')).toBe('EDITOR');
  });
});

describe('F8-04 plan read-only (plan_read_only)', () => {
  const insertReq = (ws: string, id: string, dirty = 1) =>
    db.prepare(`INSERT INTO api_requests (id, workspace_id, name, dirty) VALUES (?, ?, 'r', ?)`).run(id, ws, dirty);

  it('the trigger message names the cause; viewer wins when both apply (UI D2)', () => {
    const errOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e;
      }
      return null;
    };
    db.prepare(`UPDATE workspaces SET plan_read_only = 1 WHERE id = ?`).run(EDITOR);
    const plan = errOf(() => insertReq(EDITOR, 'p1'));
    expect(isPlanReadOnlyError(plan)).toBe(true);
    expect(readOnlyErrorFrom(plan).message).toBe(`${READ_ONLY_ERROR}: ${PLAN_READ_ONLY_MESSAGE}`);
    const viewer = errOf(() => insertReq(VIEWER, 'v1'));
    expect(isPlanReadOnlyError(viewer)).toBe(false);
    expect(readOnlyErrorFrom(viewer).message).toBe(`${READ_ONLY_ERROR}: ${VIEWER_READ_ONLY_MESSAGE}`);
    db.prepare(`UPDATE workspaces SET plan_read_only = 1 WHERE id = ?`).run(VIEWER);
    expect(isPlanReadOnlyError(errOf(() => insertReq(VIEWER, 'v2')))).toBe(false);
    // Already mapped errors keep their cause.
    expect(isPlanReadOnlyError(new WorkspaceReadOnlyError(true))).toBe(true);
    expect(isPlanReadOnlyError(new WorkspaceReadOnlyError())).toBe(false);
  });

  it('a plan read-only workspace rejects dirty writes like a viewer; pulls (dirty = 0) still write', () => {
    db.prepare(`UPDATE workspaces SET plan_read_only = 1 WHERE id = ?`).run(EDITOR);
    expect(() => insertReq(EDITOR, 'a')).toThrow(READ_ONLY_ERROR);
    expect(() => insertReq(EDITOR, 'b', 0)).not.toThrow();
    db.prepare(`UPDATE workspaces SET plan_read_only = 0 WHERE id = ?`).run(EDITOR);
    expect(() => insertReq(EDITOR, 'c')).not.toThrow();
  });

  it('an F1-era database (role column and old triggers, no plan_read_only) is upgraded once; rerunning is a no-op', () => {
    const d2 = new DatabaseSync(path.join(dir, 'f1.db'));
    d2.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
        role TEXT NOT NULL DEFAULT 'OWNER');
      CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TRIGGER trg_readonly_api_requests_insert BEFORE INSERT ON api_requests
        WHEN NEW.dirty = 1 AND (SELECT role FROM workspaces WHERE id = NEW.workspace_id) = 'VIEWER'
        BEGIN SELECT RAISE(ABORT, '${READ_ONLY_ERROR}'); END;
      INSERT INTO workspaces (id, name) VALUES ('w', 'W');
    `);
    d2.exec(WORKSPACE_GLOBALS_DDL);
    d2.exec(CHAIN_BOARDS_DDL);
    migrateWorkspaceRole(asDb(d2));
    migrateWorkspaceRole(asDb(d2));
    d2.prepare(`UPDATE workspaces SET plan_read_only = 1 WHERE id = 'w'`).run();
    expect(() => d2.prepare(`INSERT INTO api_requests (id, workspace_id, dirty) VALUES ('x', 'w', 1)`).run()).toThrow(READ_ONLY_ERROR);
    d2.prepare(`UPDATE workspaces SET plan_read_only = 0, role = 'VIEWER' WHERE id = 'w'`).run();
    expect(() => d2.prepare(`INSERT INTO api_requests (id, workspace_id, dirty) VALUES ('y', 'w', 1)`).run()).toThrow(READ_ONLY_ERROR);
    d2.close();
  });

  it('a migration cut short after ADD COLUMN (old triggers kept) is repaired on the next run (review 2nd pass #8)', () => {
    const d3 = new DatabaseSync(path.join(dir, 'cut.db'));
    d3.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
        role TEXT NOT NULL DEFAULT 'OWNER', plan_read_only INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TRIGGER trg_readonly_api_requests_insert BEFORE INSERT ON api_requests
        WHEN NEW.dirty = 1 AND (SELECT role FROM workspaces WHERE id = NEW.workspace_id) = 'VIEWER'
        BEGIN SELECT RAISE(ABORT, '${READ_ONLY_ERROR}'); END;
      INSERT INTO workspaces (id, name, plan_read_only) VALUES ('w', 'W', 1);
    `);
    d3.exec(WORKSPACE_GLOBALS_DDL);
    d3.exec(CHAIN_BOARDS_DDL);
    migrateWorkspaceRole(asDb(d3));
    expect(() => d3.prepare(`INSERT INTO api_requests (id, workspace_id, dirty) VALUES ('x', 'w', 1)`).run()).toThrow(READ_ONLY_ERROR);
    const stale = d3
      .prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_readonly_%' AND sql NOT LIKE '%plan_read_only%'`)
      .all()[0] as { n: number };
    expect(Number(stale.n)).toBe(0);
    d3.close();
  });

  it('a failing migration rolls back as a whole', () => {
    const d4 = new DatabaseSync(path.join(dir, 'fail.db'));
    // No api_requests table: creating its trigger fails after ADD COLUMN ran.
    d4.exec(`CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);`);
    expect(() => migrateWorkspaceRole(asDb(d4))).toThrow();
    const cols = (d4.prepare(`PRAGMA table_info('workspaces')`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).not.toContain('plan_read_only');
    expect(cols).not.toContain('role');
    d4.close();
  });
});
