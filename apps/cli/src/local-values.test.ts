// F1-04 CLI resolution: run with `pnpm test` (node:test + node:sqlite, no deps).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyLocalValues, readWorkspaceGlobals, type LocalValuesDb } from './local-values';
import { buildVariableMap } from '../../desktop/src/lib/variables';

// The CLI resolves variables with the desktop app's own map (name → value).
function buildVarMap(ctx: { collectionChain: never; environment: never; globals: Record<string, unknown> }): Map<string, string> {
  const vars = buildVariableMap(ctx.globals, ctx.environment, ctx.collectionChain);
  return new Map(Array.from(vars, ([k, v]) => [k, v.value]));
}

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{
  DatabaseSync: new (file: string) => LocalValuesDb & { exec(sql: string): void };
}>('node:sqlite');

function db(withTable = true) {
  const d = new DatabaseSync(':memory:');
  if (withTable) {
    d.exec(`CREATE TABLE variable_local_values (scope TEXT NOT NULL, scope_id TEXT NOT NULL, key TEXT NOT NULL,
      value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (scope, scope_id, key)) WITHOUT ROWID;
      INSERT INTO variable_local_values VALUES ('environment', 'e1', 'token', 'mine', 1);
      INSERT INTO variable_local_values VALUES ('environment', 'e1', 'host', 'local.test', 1);
      INSERT INTO variable_local_values VALUES ('collection', 'e1', 'token', 'wrong-scope', 1);`);
  }
  return d;
}

const env = () => ({
  id: 'e1',
  workspaceId: 'w',
  name: 'Dev',
  variables: [
    { key: 'token', value: '' },
    { key: 'host', value: 'shared.test' },
    { key: 'plain', value: 'p' },
  ],
});

test('local value overrides the shared value (secret with "" shared value included)', () => {
  const [e] = applyLocalValues(db(), 'environment', [env()]);
  const vars = buildVarMap({ collectionChain: [] as never, environment: e as never, globals: {} });
  assert.equal(vars.get('token'), 'mine');
  assert.equal(vars.get('host'), 'local.test');
  assert.equal(vars.get('plain'), 'p');
});

test('values of another scope or row are not applied', () => {
  const col = { ...env(), id: 'c1', parentId: null };
  const [c] = applyLocalValues(db(), 'collection', [col]);
  assert.equal(c!.variables[0]!.value, '');
});

test('a database without the table (older desktop) is read as-is', () => {
  const [e] = applyLocalValues(db(false), 'environment', [env()]);
  assert.deepEqual(e, env());
});

// F1-04 item 6: the CLI follows the desktop precedence
// env > collection (deeper beats shallower) > globals and skips disabled variables.
test('CLI: environment beats collection for the same key', () => {
  const vars = buildVarMap({
    collectionChain: [{ id: 'c', variables: [{ key: 'k', value: 'col' }] }] as never,
    environment: { id: 'e', variables: [{ key: 'k', value: 'env' }] } as never,
    globals: {},
  });
  assert.equal(vars.get('k'), 'env');
});

test('CLI: disabled variables are skipped', () => {
  const vars = buildVarMap({
    collectionChain: [] as never,
    environment: { id: 'e', variables: [{ key: 'k', value: 'off', enabled: false }] } as never,
    globals: {},
  });
  assert.equal(vars.has('k'), false);
});

test('CLI: deeper collection beats its parent, collection beats globals', () => {
  // collectionChainFor order: deepest first.
  const vars = buildVarMap({
    collectionChain: [
      { id: 'child', variables: [{ key: 'k', value: 'child' }] },
      { id: 'root', variables: [{ key: 'k', value: 'root' }, { key: 'g', value: 'root-g' }] },
    ] as never,
    environment: null as never,
    globals: { k: 'global', g: 'global-g', only: 'global-only' },
  });
  assert.equal(vars.get('k'), 'child');
  assert.equal(vars.get('g'), 'root-g');
  assert.equal(vars.get('only'), 'global-only');
});

// F3-01: globals are per workspace: shared row (enabled) overlaid by this
// device's values; a pre-F3 database (no workspace_globals) returns null so
// the caller reads the legacy app_state globals.
test('CLI: workspace globals = shared (enabled) + local values, per workspace', () => {
  const d = db();
  d.exec(`CREATE TABLE workspace_globals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO workspace_globals VALUES ('w1', 'w1',
      '[{"key":"host","value":"shared"},{"key":"token","value":"","secret":true},{"key":"off","value":"x","enabled":false}]',
      0, '3', NULL, 1, 1);
    INSERT INTO variable_local_values VALUES ('global', 'w1', 'token', 'mine', 1);
    INSERT INTO variable_local_values VALUES ('global', 'w1', 'legacy', 'migrated', 1);
    INSERT INTO variable_local_values VALUES ('global', 'w2', 'legacy', 'other-ws', 1);`);
  assert.deepEqual(readWorkspaceGlobals(d, 'w1'), { host: 'shared', token: 'mine', legacy: 'migrated' });
  assert.deepEqual(readWorkspaceGlobals(d, 'w2'), { legacy: 'other-ws' });
  assert.deepEqual(readWorkspaceGlobals(d, 'none'), {});
});

test('CLI: a disabled shared global does not resolve, even with a local value', () => {
  const d = db();
  d.exec(`CREATE TABLE workspace_globals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, variables TEXT NOT NULL DEFAULT '[]',
      dirty INTEGER NOT NULL DEFAULT 0, remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO workspace_globals VALUES ('w1', 'w1',
      '[{"key":"token","value":"shared","enabled":false},{"key":"host","value":"h"}]', 0, '3', NULL, 1, 1);
    INSERT INTO variable_local_values VALUES ('global', 'w1', 'token', 'mine', 1);
    INSERT INTO variable_local_values VALUES ('global', 'w1', 'scratch', '1', 1);`);
  assert.deepEqual(readWorkspaceGlobals(d, 'w1'), { host: 'h', scratch: '1' });
});

test('CLI: a database without workspace_globals (older desktop) falls back', () => {
  assert.equal(readWorkspaceGlobals(db(), 'w1'), null);
});
