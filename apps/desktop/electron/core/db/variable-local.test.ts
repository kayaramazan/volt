import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  SECRET_MASK,
  SECRETS_LOCAL_FLAG,
  VARIABLE_LOCAL_DDL,
  applyLocalPlan,
  deleteLocalValuesFor,
  effectiveValue,
  migrateSecretsToLocal,
  planScriptWrites,
  planVariableWrite,
  preserveLocalOnPull,
  readLocalValues,
  sameVariables,
  setLocalValue,
  toSharedVariables,
  withLocalValues,
  type LocalSqlDb,
} from './variable-local';

// better-sqlite3 is built for Electron's ABI, so tests use Node's built-in
// SQLite. Builtins via getBuiltinModule: the renderer vite plugin rewrites node imports.
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => LocalSqlDb & { close(): void } }>(
  'node:sqlite',
);

let db: LocalSqlDb & { close(): void };

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE environments (id TEXT PRIMARY KEY, variables TEXT NOT NULL DEFAULT '[]', dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, variables TEXT NOT NULL DEFAULT '[]', dirty INTEGER NOT NULL DEFAULT 0);
  `);
  db.exec(VARIABLE_LOCAL_DDL);
});
afterEach(() => db.close());

const local = (scope: 'environment' | 'collection', id: string) =>
  readLocalValues(db, scope, [id]).get(id) ?? new Map<string, string>();

describe('resolution precedence', () => {
  it('effective value is local ?? shared', () => {
    expect(effectiveValue({ value: 'shared', localValue: 'mine' })).toBe('mine');
    expect(effectiveValue({ value: 'shared', localValue: null })).toBe('shared');
    expect(effectiveValue({ value: 'shared' })).toBe('shared');
    expect(effectiveValue({ value: 'shared', localValue: '' })).toBe('');
  });

  it('reads several rows of one scope in one query and fills localValue', () => {
    setLocalValue(db, 'environment', 'e1', 'token', 'a');
    setLocalValue(db, 'environment', 'e2', 'token', 'b');
    setLocalValue(db, 'collection', 'e1', 'token', 'other-scope');
    const m = readLocalValues(db, 'environment', ['e1', 'e2', 'e3']);
    expect(m.get('e1')?.get('token')).toBe('a');
    expect(m.get('e2')?.get('token')).toBe('b');
    expect(m.has('e3')).toBe(false);
    expect(withLocalValues([{ key: 'token', value: '' }, { key: 'x', value: '1' }], m.get('e1'))).toEqual([
      { key: 'token', value: '', localValue: 'a' },
      { key: 'x', value: '1', localValue: null },
    ]);
  });
});

describe('write rules', () => {
  it('moves a secret value to the local table and blanks the shared value', () => {
    const plan = planVariableWrite(
      [
        { key: 'token', value: 's3cret', secret: true },
        { key: 'host', value: 'h', localValue: undefined },
      ],
      new Map(),
    );
    expect(plan.shared).toEqual([
      { key: 'token', value: '', secret: true },
      { key: 'host', value: 'h' },
    ]);
    expect(plan.upserts).toEqual([['token', 's3cret']]);
    expect(plan.deletes).toEqual([]);
  });

  it('localValue wins, null/"" clears, the mask means unchanged, gone keys are deleted', () => {
    const existing = new Map([
      ['a', 'old'],
      ['b', 'keep'],
      ['c', 'clear-me'],
      ['gone', 'x'],
    ]);
    const plan = planVariableWrite(
      [
        { key: 'a', value: '', secret: true, localValue: 'new' },
        { key: 'b', value: SECRET_MASK, secret: true },
        { key: 'c', value: '', secret: true, localValue: '' },
        { key: 'd', value: 'shared', localValue: null },
      ],
      existing,
    );
    expect(plan.upserts).toEqual([['a', 'new']]);
    expect(plan.deletes.sort()).toEqual(['c', 'gone']);
    expect(plan.shared.every((v) => !('localValue' in v))).toBe(true);
  });

  it('applies upserts and deletes', () => {
    applyLocalPlan(db, 'environment', 'e1', { upserts: [['a', '1'], ['b', '2']], deletes: [] });
    applyLocalPlan(db, 'environment', 'e1', { upserts: [['a', '3']], deletes: ['b'] });
    expect([...local('environment', 'e1')]).toEqual([['a', '3']]);
  });

  it('sameVariables ignores key order, so a local-only save skips the synced row', () => {
    const stored = [{ key: 'token', value: '', secretRef: null, enabled: true, secret: true }];
    const viaIpc = toSharedVariables([{ key: 'token', value: '', secretRef: null, localValue: 'mine', enabled: true, secret: true }]);
    expect(sameVariables(stored, viaIpc)).toBe(true);
    expect(sameVariables(stored, [{ ...stored[0]!, enabled: false }])).toBe(false);
  });

  it('deletes every local value of a workspace’s rows', () => {
    setLocalValue(db, 'environment', 'e1', 'a', '1');
    setLocalValue(db, 'environment', 'e2', 'a', '1');
    deleteLocalValuesFor(db, 'environment', ['e1']);
    expect(local('environment', 'e1').size).toBe(0);
    expect(local('environment', 'e2').size).toBe(1);
  });
});

describe('pull keeps local secrets', () => {
  it('copies the existing local JSON value when an empty secret arrives without a local entry', () => {
    const before = JSON.stringify([{ key: 'token', value: 'mine' }, { key: 'host', value: 'h' }]);
    preserveLocalOnPull(db, 'environment', 'e1', before, [
      { key: 'token', value: '', secret: true },
      { key: 'host', value: 'h2' },
    ]);
    expect([...local('environment', 'e1')]).toEqual([['token', 'mine']]);
  });

  it('never overwrites an existing local value and drops entries for removed keys', () => {
    setLocalValue(db, 'collection', 'c1', 'token', 'newer');
    setLocalValue(db, 'collection', 'c1', 'removed', 'x');
    preserveLocalOnPull(db, 'collection', 'c1', JSON.stringify([{ key: 'token', value: 'old', secret: true }]), [
      { key: 'token', value: '', secret: true },
    ]);
    expect([...local('collection', 'c1')]).toEqual([['token', 'newer']]);
  });

  it('does nothing for non-secret or non-empty incoming values', () => {
    preserveLocalOnPull(db, 'environment', 'e1', JSON.stringify([{ key: 'a', value: 'x' }]), [
      { key: 'a', value: '' },
    ]);
    expect(local('environment', 'e1').size).toBe(0);
  });
});

describe('one-off migration (secrets.local.v1)', () => {
  it('copies non-empty secrets in batches, leaves JSON and dirty alone, and runs once', () => {
    const ins = db.prepare(`INSERT INTO environments (id, variables) VALUES (?, ?)`);
    for (let i = 0; i < 5; i++) {
      ins.run(`e${i}`, JSON.stringify([
        { key: 'token', value: `t${i}`, secret: true },
        { key: 'empty', value: '', secret: true },
        { key: 'plain', value: 'p' },
      ]));
    }
    db.prepare(`INSERT INTO collections (id, variables) VALUES (?, ?)`).run(
      'c1',
      JSON.stringify([{ key: 'k', value: 'v', secret: true }]),
    );
    setLocalValue(db, 'environment', 'e0', 'token', 'already-local');

    expect(migrateSecretsToLocal(db, 2)).toBe(6);
    expect(local('environment', 'e0').get('token')).toBe('already-local');
    expect(local('environment', 'e4').get('token')).toBe('t4');
    expect(local('environment', 'e4').has('empty')).toBe(false);
    expect(local('environment', 'e4').has('plain')).toBe(false);
    expect(local('collection', 'c1').get('k')).toBe('v');
    const rows = db.prepare(`SELECT variables, dirty FROM environments`).all() as Array<{ variables: string; dirty: number }>;
    expect(rows.every((r) => r.dirty === 0 && r.variables.includes('"value":"t'))).toBe(true);
    expect(db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(SECRETS_LOCAL_FLAG)).toHaveLength(1);

    setLocalValue(db, 'environment', 'e4', 'token', 'changed');
    expect(migrateSecretsToLocal(db, 2)).toBe(0);
    expect(local('environment', 'e4').get('token')).toBe('changed');
  });
});

describe('script writes', () => {
  const shared = [
    { key: 'token', value: '', secret: true },
    { key: 'host', value: 'h' },
    { key: 'off', value: 'o', enabled: false },
  ];

  it('setting an existing key writes only the local table', () => {
    const p = planScriptWrites(shared, { token: 'refreshed', host: 'local-host' });
    expect(p.sharedChanged).toBe(false);
    expect(p.upserts).toEqual([['token', 'refreshed'], ['host', 'local-host']]);
    expect(p.shared).toEqual(shared);
  });

  it('a new key is added with an empty shared value; unset removes it; a disabled key is re-enabled', () => {
    const p = planScriptWrites(shared, { fresh: 'v', host: null, off: 'on' });
    expect(p.sharedChanged).toBe(true);
    expect(p.shared).toEqual([
      { key: 'token', value: '', secret: true },
      { key: 'off', value: 'o', enabled: true },
      { key: 'fresh', value: '', enabled: true },
    ]);
    expect(p.upserts).toEqual([['fresh', 'v'], ['off', 'on']]);
    expect(p.deletes).toEqual(['host']);
  });
});
