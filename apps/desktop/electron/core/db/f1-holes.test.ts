// Functional tester: negative cases for F1-02 / F1-04 against real SQLite
// (node:sqlite) using the production triggers and local-value functions.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { discardLocalChangesTx, migrateWorkspaceRole, normalizeRole } from './readonly';
import { WORKSPACE_GLOBALS_DDL } from './globals';
import { CHAIN_BOARDS_DDL } from './chain-boards';
import {
  SECRETS_LOCAL_FLAG,
  VARIABLE_LOCAL_DDL,
  applyLocalPlan,
  applyScriptEnvWrites,
  migrateSecretsToLocal,
  planLocalWrite,
  planVariableWrite,
  preserveLocalOnPull,
  readLocalValues,
  type LocalSqlDb,
} from './variable-local';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
type Stmt = { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
type Db = { exec(sql: string): void; close(): void; prepare(sql: string): Stmt };
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

let db: Db;
const V = 'ws-viewer';
const E = 'ws-editor';
const P = 'ws-personal';

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, remote_revision TEXT NOT NULL DEFAULT '0', dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'c', variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER);
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'r',
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER);
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'e', variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO workspaces (id, name) VALUES ('${V}', 'V'), ('${E}', 'E'), ('${P}', 'P');
  `);
  db.exec(VARIABLE_LOCAL_DDL);
  db.exec(WORKSPACE_GLOBALS_DDL); // F3-00: registry table + its triggers
  db.exec(CHAIN_BOARDS_DDL); // F3-02: registry table
  migrateWorkspaceRole(db);
  db.prepare(`UPDATE workspaces SET role='VIEWER' WHERE id=?`).run(V);
  db.prepare(`UPDATE workspaces SET role='EDITOR' WHERE id=?`).run(E);
});
afterEach(() => db.close());

const rejects = (fn: () => unknown) => expect(fn).toThrow(/WORKSPACE_READ_ONLY/);
const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;

describe('F1-02 item 1: role null / missing is never viewer', () => {
  it('normalizeRole: null (personal) -> OWNER, missing -> keep stored, junk -> OWNER', () => {
    expect(normalizeRole(null)).toBe('OWNER');
    expect(normalizeRole(undefined)).toBeUndefined();
    expect(normalizeRole('viewer')).toBe('OWNER'); // unknown casing never becomes VIEWER
    expect(normalizeRole('')).toBe('OWNER');
  });
  it('a workspace that never got a role (default OWNER) accepts dirty writes in all tables', () => {
    for (const t of ['collections', 'api_requests', 'environments']) {
      db.prepare(`INSERT INTO ${t} (id, workspace_id, dirty) VALUES (?, ?, 1)`).run(`${t}-1`, P);
    }
    expect(n(`SELECT COUNT(*) n FROM collections WHERE dirty=1 AND workspace_id=?`, P)).toBe(1);
  });
});

describe('F1-02 item 1: EDITOR -> VIEWER downgrade with dirty rows pending', () => {
  beforeEach(() => {
    db.prepare(`UPDATE workspaces SET role='EDITOR' WHERE id=?`).run(V); // was an editor
    for (const w of [V, E]) {
      db.prepare(`INSERT INTO collections (id, workspace_id, dirty, remote_revision) VALUES (?, ?, 1, '0')`).run(`new-${w}`, w);
      db.prepare(`INSERT INTO collections (id, workspace_id, dirty, remote_revision) VALUES (?, ?, 1, '5')`).run(`edited-${w}`, w);
      db.prepare(`INSERT INTO api_requests (id, workspace_id, dirty, remote_revision) VALUES (?, ?, 1, '5')`).run(`req-${w}`, w);
      db.prepare(`INSERT INTO environments (id, workspace_id, dirty, remote_revision) VALUES (?, ?, 1, '0')`).run(`env-${w}`, w);
    }
    db.prepare(`UPDATE workspaces SET dirty=1 WHERE id IN (?, ?)`).run(V, E);
    db.prepare(`UPDATE workspaces SET role='VIEWER' WHERE id=?`).run(V); // downgraded
  });

  it('re-editing an already-dirty row is now refused (no silent growth of the parked set)', () => {
    rejects(() => db.prepare(`UPDATE collections SET name='again', dirty=1 WHERE id=?`).run(`edited-${V}`));
    rejects(() => db.prepare(`UPDATE api_requests SET name='again', dirty=1 WHERE id=?`).run(`req-${V}`));
  });

  it('pull overwrite (dirty=0) still works on a dirty row, other workspace unaffected', () => {
    db.prepare(`UPDATE collections SET name='server', dirty=0, remote_revision='9' WHERE id=?`).run(`edited-${V}`);
    expect(n(`SELECT COUNT(*) n FROM collections WHERE id=? AND dirty=0 AND name='server'`, `edited-${V}`)).toBe(1);
    db.prepare(`UPDATE collections SET name='ok', dirty=1 WHERE id=?`).run(`edited-${E}`);
  });

  it('discard: never-synced rows hard-deleted, rest dirty=0, other workspace keeps every pending change', () => {
    const touched = discardLocalChangesTx(db, V);
    expect(touched).toBeGreaterThan(0);
    expect(n(`SELECT COUNT(*) n FROM collections WHERE workspace_id=? AND id=?`, V, `new-${V}`)).toBe(0);
    expect(n(`SELECT COUNT(*) n FROM environments WHERE workspace_id=?`, V)).toBe(0);
    for (const t of ['collections', 'api_requests', 'environments']) {
      expect(n(`SELECT COUNT(*) n FROM ${t} WHERE workspace_id=? AND dirty=1`, V)).toBe(0);
    }
    expect(n(`SELECT COUNT(*) n FROM collections WHERE id=?`, `edited-${V}`)).toBe(1);
    // workspace E untouched
    expect(n(`SELECT COUNT(*) n FROM collections WHERE workspace_id=? AND dirty=1`, E)).toBe(2);
    expect(n(`SELECT COUNT(*) n FROM api_requests WHERE workspace_id=? AND dirty=1`, E)).toBe(1);
    expect(n(`SELECT COUNT(*) n FROM environments WHERE workspace_id=? AND dirty=1`, E)).toBe(1);
    expect(db.prepare(`SELECT dirty, remote_revision FROM workspaces WHERE id=?`).get(E)).toMatchObject({ dirty: 1 });
    // idempotent: second discard is a no-op that does not throw
    expect(discardLocalChangesTx(db, V)).toBe(0);
  });
});

describe('F1-02 item 2: trigger bypass attempts', () => {
  it('INSERT OR REPLACE, UPSERT DO UPDATE, multi-row UPDATE and soft delete with dirty=1 are all refused', () => {
    db.prepare(`INSERT INTO collections (id, workspace_id, dirty) VALUES ('c1', ?, 0)`).run(V);
    rejects(() => db.prepare(`INSERT OR REPLACE INTO collections (id, workspace_id, dirty) VALUES ('c1', ?, 1)`).run(V));
    rejects(() =>
      db.prepare(`INSERT INTO collections (id, workspace_id, dirty) VALUES ('c1', ?, 1) ON CONFLICT(id) DO UPDATE SET dirty=1`).run(V),
    );
    rejects(() => db.prepare(`UPDATE collections SET dirty=1 WHERE workspace_id=?`).run(V));
    rejects(() => db.prepare(`UPDATE collections SET deleted_at=1, dirty=1 WHERE id='c1'`).run());
    expect(n(`SELECT COUNT(*) n FROM collections WHERE dirty=1`)).toBe(0);
  });
  it('moving a dirty row from an editor workspace into a viewer workspace is refused', () => {
    db.prepare(`INSERT INTO api_requests (id, workspace_id, dirty) VALUES ('r1', ?, 1)`).run(E);
    rejects(() => db.prepare(`UPDATE api_requests SET workspace_id=? WHERE id='r1'`).run(V));
  });
  it('a viewer can still hard delete is NOT blocked (documents current behaviour: local-only data loss path)', () => {
    db.prepare(`INSERT INTO api_requests (id, workspace_id, dirty, remote_revision) VALUES ('r2', ?, 0, '7')`).run(V);
    expect(() => db.prepare(`DELETE FROM api_requests WHERE id='r2'`).run()).not.toThrow();
  });
});

describe('F1-04 item 3: viewer local values and script writes', () => {
  const vars = [
    { key: 'token', value: '', secret: true },
    { key: 'host', value: 'h' },
  ];
  beforeEach(() => {
    db.prepare(`INSERT INTO environments (id, workspace_id, variables) VALUES ('ev', ?, ?)`).run(V, JSON.stringify(vars));
  });
  const row = () => db.prepare(`SELECT variables, dirty FROM environments WHERE id='ev'`).get() as { variables: string; dirty: number };
  const localOf = () => readLocalValues(db, 'environment', ['ev']).get('ev') ?? new Map<string, string>();

  it('viewer sets then clears own secret value: no dirty, not blocked, synced row untouched', () => {
    const before = row().variables;
    const plan = planVariableWrite([{ key: 'token', value: '', secret: true, localValue: 'mine' }, vars[1]!], new Map());
    applyLocalPlan(db, 'environment', 'ev', plan);
    expect(localOf().get('token')).toBe('mine');
    const clear = planVariableWrite([{ key: 'token', value: '', secret: true, localValue: null }, vars[1]!], localOf());
    applyLocalPlan(db, 'environment', 'ev', clear);
    expect(localOf().has('token')).toBe(false);
    expect(row()).toEqual({ variables: before, dirty: 0 });
  });

  it('script pm.environment.set on a secret key works for a viewer (local only)', () => {
    expect(applyScriptEnvWrites(db, 'ev', { token: 'refreshed' })).toBe('local');
    expect(localOf().get('token')).toBe('refreshed');
    expect(row().dirty).toBe(0);
  });

  it('script set on an existing non-secret key also stays local for a viewer', () => {
    expect(applyScriptEnvWrites(db, 'ev', { host: 'x' })).toBe('local');
    expect(row().dirty).toBe(0);
  });

  it('script set creating a NEW key / unset of a key in a viewer workspace is skipped without error', () => {
    const before = row();
    expect(applyScriptEnvWrites(db, 'ev', { fresh: 'v' })).toBe('read-only');
    expect(applyScriptEnvWrites(db, 'ev', { host: null })).toBe('read-only');
    expect(row()).toEqual(before);
  });

  it('a script write that is only partly allowed does not leave a dirty row behind', () => {
    applyScriptEnvWrites(db, 'ev', { token: 't', fresh: 'v' });
    expect(row().dirty).toBe(0);
    expect(n(`SELECT COUNT(*) n FROM environments WHERE dirty=1`)).toBe(0);
  });

  it('editor workspace: same new-key write goes shared+dirty', () => {
    db.prepare(`INSERT INTO environments (id, workspace_id, variables) VALUES ('ee', ?, ?)`).run(E, JSON.stringify(vars));
    expect(applyScriptEnvWrites(db, 'ee', { fresh: 'v' })).toBe('shared');
    expect(n(`SELECT dirty n FROM environments WHERE id='ee'`)).toBe(1);
  });
});

describe('F1-04 item 5: migration secrets.local.v1', () => {
  const secretsJson = (i: number) =>
    JSON.stringify([
      { key: 'token', value: `tok-${i}`, secret: true },
      { key: 'plain', value: 'p' },
    ]);

  function seed(count: number) {
    db.exec('BEGIN');
    const ie = db.prepare(`INSERT INTO environments (id, workspace_id, variables) VALUES (?, ?, ?)`);
    for (let i = 0; i < count; i++) ie.run(`env-${String(i).padStart(5, '0')}`, E, secretsJson(i));
    db.exec('COMMIT');
  }

  it('crash mid-way: flag unset, committed batches kept, JSON untouched, resume completes, re-run is a no-op', () => {
    seed(30);
    let inserts = 0;
    const flaky: LocalSqlDb = {
      exec: (s) => db.exec(s),
      prepare: (sql) => {
        const st = db.prepare(sql);
        if (!sql.includes('INSERT OR IGNORE INTO variable_local_values')) return st;
        return {
          all: (...p) => st.all(...p),
          run: (...p) => {
            if (++inserts === 17) throw new Error('crash');
            return st.run(...p);
          },
        };
      },
    };
    expect(() => migrateSecretsToLocal(flaky, 5)).toThrow('crash');
    expect(db.prepare(`SELECT 1 FROM app_state WHERE key=?`).all(SECRETS_LOCAL_FLAG)).toHaveLength(0);
    const partial = n(`SELECT COUNT(*) n FROM variable_local_values`);
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(30);

    migrateSecretsToLocal(db, 5);
    expect(n(`SELECT COUNT(*) n FROM variable_local_values`)).toBe(30);
    expect(db.prepare(`SELECT value FROM variable_local_values WHERE scope_id='env-00029'`).get()).toEqual({ value: 'tok-29' });
    expect(n(`SELECT COUNT(*) n FROM environments WHERE dirty=1`)).toBe(0);
    expect(n(`SELECT COUNT(*) n FROM environments WHERE variables LIKE '%tok-%'`)).toBe(30);
    expect(migrateSecretsToLocal(db, 5)).toBe(0);
  });

  it('then a pull of the blanked row keeps the local value (and a teammate-blanked row with no local entry copies it first)', () => {
    db.prepare(`INSERT INTO environments (id, workspace_id, variables) VALUES ('ep', ?, ?)`).run(E, secretsJson(1));
    migrateSecretsToLocal(db);
    const blank = [{ key: 'token', value: '', secret: true }, { key: 'plain', value: 'p' }];
    preserveLocalOnPull(db, 'environment', 'ep', secretsJson(1), blank);
    db.prepare(`UPDATE environments SET variables=?, dirty=0 WHERE id='ep'`).run(JSON.stringify(blank));
    expect(readLocalValues(db, 'environment', ['ep']).get('ep')?.get('token')).toBe('tok-1');
    // second blanked pull (JSON already blank) must not lose it either
    preserveLocalOnPull(db, 'environment', 'ep', JSON.stringify(blank), blank);
    expect(readLocalValues(db, 'environment', ['ep']).get('ep')?.get('token')).toBe('tok-1');
  });

  it('5,000 environments with secrets migrate in bounded time (startup block)', () => {
    seed(5000);
    const t0 = performance.now();
    expect(migrateSecretsToLocal(db)).toBe(5000);
    const ms = performance.now() - t0;
    console.log(`[tester] migrate 5000 env rows: ${ms.toFixed(0)} ms (synchronous, single main-process block)`);
    expect(ms).toBeLessThan(2000);
  });
});

describe('F1-04 item 6: stale local value after secret -> non-secret flip', () => {
  it('flipping a secret off with an explicit shared value should not leave the old local value shadowing it', () => {
    const existing = new Map([['t', 'old-local']]);
    const prevSecret = new Set(['t']);
    const plan = planVariableWrite([{ key: 't', value: 'new-shared', secret: false }], existing, prevSecret);
    // The stale local entry is removed so the shared value is effective.
    expect(plan.deletes).toContain('t');
    expect(plan.upserts).toEqual([]);
    // Even when the editor echoes the old local value back.
    const echoed = planVariableWrite([{ key: 't', value: 'new-shared', secret: false, localValue: 'old-local' }], existing, prevSecret);
    expect(echoed.deletes).toContain('t');
  });

  it('a non-secret that was never secret keeps its local (script) value', () => {
    const plan = planVariableWrite([{ key: 't', value: 'shared' }], new Map([['t', 'from-script']]), new Set());
    expect(plan.deletes).toEqual([]);
  });

  it('planLocalWrite reads the previous secret flags from the stored row', () => {
    db.prepare(`INSERT INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES ('environment', 'ef', 't', 'old-local', 1)`).run();
    const out = planLocalWrite(db, 'environment', 'ef', JSON.stringify([{ key: 't', value: '', secret: true }]), [{ key: 't', value: 'new-shared' }]);
    expect(out?.plan.deletes).toEqual(['t']);
  });
});
