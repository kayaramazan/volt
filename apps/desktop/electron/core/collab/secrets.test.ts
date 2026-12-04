import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { VARIABLE_LOCAL_DDL, type LocalSqlDb } from '../db/variable-local';
import { findSecretsInBody, redactSecrets } from './secrets';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => LocalSqlDb & { close(): void } }>('node:sqlite');

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
let db: LocalSqlDb & { close(): void };

function local(scope: string, id: string, key: string, value: string) {
  db.prepare('INSERT INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES (?,?,?,?,1)').run(scope, id, key, value);
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT, variables TEXT, deleted_at INTEGER);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT, variables TEXT, deleted_at INTEGER);
    CREATE TABLE workspace_globals (id TEXT PRIMARY KEY, workspace_id TEXT, variables TEXT, deleted_at INTEGER);
    ${VARIABLE_LOCAL_DDL}
  `);
  const vars = JSON.stringify([
    { key: 'apiToken', value: '', secret: true },
    { key: 'host', value: 'example.test' },
    { key: 'short', value: '', secret: true },
  ]);
  db.prepare('INSERT INTO environments VALUES (?,?,?,NULL)').run('e1', WS, vars);
  db.prepare('INSERT INTO environments VALUES (?,?,?,NULL)').run('e2', OTHER, vars);
  local('environment', 'e1', 'apiToken', 'sk_live_abcdef123');
  local('environment', 'e1', 'short', 'abc');
  local('environment', 'e1', 'host', 'example.test');
  local('environment', 'e2', 'apiToken', 'other-ws-secret-1');
});
afterEach(() => db.close());

describe('findSecretsInBody', () => {
  it('finds a secret value of the workspace and names its key', () => {
    const hits = findSecretsInBody(db, WS, 'please use sk_live_abcdef123 for this');
    expect(hits).toEqual([{ key: 'apiToken', value: 'sk_live_abcdef123' }]);
  });

  it('ignores values under 6 chars, non-secret values and other workspaces', () => {
    expect(findSecretsInBody(db, WS, 'abc and example.test')).toEqual([]);
    expect(findSecretsInBody(db, WS, 'other-ws-secret-1')).toEqual([]);
  });

  it('checks folder and global secrets and skips deleted rows', () => {
    const vars = JSON.stringify([{ key: 'pw', value: '', secret: true }]);
    db.prepare('INSERT INTO collections VALUES (?,?,?,NULL)').run('c1', WS, vars);
    db.prepare('INSERT INTO workspace_globals VALUES (?,?,?,NULL)').run(WS, WS, vars);
    db.prepare('INSERT INTO collections VALUES (?,?,?,5)').run('c2', WS, vars);
    local('collection', 'c1', 'pw', 'folder-secret-9');
    local('global', WS, 'pw', 'global-secret-9');
    local('collection', 'c2', 'pw', 'deleted-secret-9');
    const keys = findSecretsInBody(db, WS, 'a folder-secret-9 b global-secret-9 c deleted-secret-9').map((h) => h.value);
    expect(keys.sort()).toEqual(['folder-secret-9', 'global-secret-9']);
  });

  it('returns nothing for a body shorter than the minimum', () => {
    expect(findSecretsInBody(db, WS, 'abc')).toEqual([]);
  });
});

describe('redactSecrets', () => {
  it('replaces every occurrence with {{key}}', () => {
    const hits = findSecretsInBody(db, WS, 'x sk_live_abcdef123 y sk_live_abcdef123');
    expect(redactSecrets('x sk_live_abcdef123 y sk_live_abcdef123', hits)).toBe('x {{apiToken}} y {{apiToken}}');
  });
});
