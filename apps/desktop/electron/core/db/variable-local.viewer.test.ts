// F1-04 x F1-02: a VIEWER can keep its own secret values. Local-value-only
// edits, script writes and the pull-copy never write the synced rows with
// dirty=1, so the trg_readonly_* triggers never fire for them.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { READ_ONLY_ERROR, migrateWorkspaceRole } from './readonly';
import { WORKSPACE_GLOBALS_DDL } from './globals';
import { CHAIN_BOARDS_DDL } from './chain-boards';
import {
  VARIABLE_LOCAL_DDL,
  applyLocalPlan,
  applyScriptEnvWrites,
  copyCollectionLocalValues,
  planLocalWrite,
  preserveLocalOnPull,
  readLocalValues,
  type LocalSqlDb,
} from './variable-local';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => LocalSqlDb & { close(): void } }>(
  'node:sqlite',
);

const WS = '11111111-1111-4111-8111-111111111111';
const ENV = '33333333-3333-4333-8333-333333333333';
const SHARED = JSON.stringify([
  { key: 'token', value: '', secret: true },
  { key: 'host', value: 'shared.test' },
]);

let db: LocalSqlDb & { close(): void };

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
  `);
  db.exec(WORKSPACE_GLOBALS_DDL); // F3-00: registry table + its triggers
  db.exec(CHAIN_BOARDS_DDL); // F3-02: registry table
  migrateWorkspaceRole(db);
  db.exec(VARIABLE_LOCAL_DDL);
  db.prepare(`INSERT INTO workspaces (id, name, role) VALUES (?, 'Team', 'VIEWER')`).run(WS);
  db.prepare(`INSERT INTO environments (id, workspace_id, variables) VALUES (?, ?, ?)`).run(ENV, WS, SHARED);
});
afterEach(() => db.close());

const envRow = () =>
  db.prepare(`SELECT variables, dirty FROM environments WHERE id = ?`).all(ENV)[0] as { variables: string; dirty: number };
const localOf = () => readLocalValues(db, 'environment', [ENV]).get(ENV) ?? new Map<string, string>();

describe('VIEWER workspace keeps its own secret values', () => {
  it('the triggers are active: a dirty write to the row is refused', () => {
    expect(() => db.prepare(`UPDATE environments SET dirty = 1 WHERE id = ?`).run(ENV)).toThrow(READ_ONLY_ERROR);
  });

  it('"Set your value" (env:update with only a localValue change) writes only the local table', () => {
    // What the editor sends: the stored list with this device's value for the secret.
    const incoming = [
      { key: 'token', value: '', secret: true, localValue: 'my-token', secretRef: null, enabled: undefined },
      { key: 'host', value: 'shared.test', localValue: null },
    ];
    const local = planLocalWrite(db, 'environment', ENV, envRow().variables, incoming)!;
    expect(local.sameShared).toBe(true); // updateEnvironment then skips the row write
    applyLocalPlan(db, 'environment', ENV, local.plan);

    expect(localOf().get('token')).toBe('my-token');
    expect(envRow()).toEqual({ variables: SHARED, dirty: 0 });
  });

  it('also when the row still holds a pre-scrub plaintext secret', () => {
    db.prepare(`UPDATE environments SET variables = ? WHERE id = ?`).run(
      JSON.stringify([{ key: 'token', value: 'old-plain', secret: true }]),
      ENV,
    );
    const local = planLocalWrite(db, 'environment', ENV, envRow().variables, [
      { key: 'token', value: '', secret: true, localValue: 'mine' },
    ])!;
    expect(local.sameShared).toBe(true);
  });

  it('script writes to an existing secret go to the local table, without touching the row', () => {
    expect(applyScriptEnvWrites(db, ENV, { token: 'refreshed', host: 'mine.test' })).toBe('local');
    expect(localOf().get('token')).toBe('refreshed');
    expect(localOf().get('host')).toBe('mine.test');
    expect(envRow()).toEqual({ variables: SHARED, dirty: 0 });
  });

  it('a script creating a new key: the row write is refused, the local value is kept', () => {
    expect(applyScriptEnvWrites(db, ENV, { token: 't', fresh: 'v' })).toBe('read-only');
    expect(localOf().get('token')).toBe('t');
    expect(localOf().get('fresh')).toBe('v');
    expect(envRow()).toEqual({ variables: SHARED, dirty: 0 });
  });

  it('pull-copy runs inside a pull (dirty=0), which the triggers allow', () => {
    db.prepare(`UPDATE environments SET variables = ? WHERE id = ?`).run(
      JSON.stringify([{ key: 'token', value: 'was-plain', secret: true }]),
      ENV,
    );
    db.exec('BEGIN');
    preserveLocalOnPull(db, 'environment', ENV, envRow().variables, [{ key: 'token', value: '', secret: true }]);
    db.prepare(`UPDATE environments SET variables = ?, dirty = 0 WHERE id = ?`).run(SHARED, ENV);
    db.exec('COMMIT');
    expect(localOf().get('token')).toBe('was-plain');
    expect(envRow().dirty).toBe(0);
  });
});

describe('duplicating a collection copies its secret values', () => {
  it('copies collection-scope values to the new id, leaves other scopes and existing rows alone', () => {
    const ins = db.prepare(`INSERT INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES (?, ?, ?, ?, 1)`);
    ins.run('collection', 'c-src', 'token', 'sek', );
    ins.run('collection', 'c-src', 'other', 'o');
    ins.run('environment', 'c-src', 'env-only', 'e');
    ins.run('collection', 'c-new', 'other', 'keep');
    copyCollectionLocalValues(db, 'c-src', 'c-new', 5);
    const rows = db
      .prepare(`SELECT scope, scope_id AS id, key, value FROM variable_local_values WHERE scope_id = 'c-new' ORDER BY key`)
      .all();
    expect(rows).toEqual([
      { scope: 'collection', id: 'c-new', key: 'other', value: 'keep' },
      { scope: 'collection', id: 'c-new', key: 'token', value: 'sek' },
    ]);
    expect(db.prepare(`SELECT COUNT(*) n FROM variable_local_values WHERE scope_id = 'c-src'`).all()).toEqual([{ n: 3 }]);
  });
});
