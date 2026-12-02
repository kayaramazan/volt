// `volt list workspaces` against the desktop app's real `workspaces` DDL
// (read from electron/core/db/connection.ts), so a column the app does not
// have (e.g. deleted_at) fails here instead of on a user's profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { queryWorkspaceByName, queryWorkspaces, type WorkspacesDb } from './workspaces';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{
  DatabaseSync: new (file: string) => WorkspacesDb & { exec(sql: string): void };
}>('node:sqlite');

function appDb() {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/electron/core/db/connection.ts'),
    'utf8',
  );
  const ddl = /CREATE TABLE IF NOT EXISTS workspaces \([\s\S]*?\n\s*\);/.exec(src)?.[0];
  assert.ok(ddl, 'workspaces DDL not found in connection.ts');
  const db = new DatabaseSync(':memory:');
  db.exec(ddl);
  // F1-02 migration (readonly.ts) adds role; the CLI must not depend on it either way.
  db.exec(`ALTER TABLE workspaces ADD COLUMN role TEXT NOT NULL DEFAULT 'OWNER'`);
  db.exec(`INSERT INTO workspaces (id, name, active_environment_id, created_at, updated_at) VALUES
    ('w2', 'Zeta', NULL, 1, 1), ('w1', 'Acme', 'e1', 1, 1)`);
  return db;
}

test('list workspaces runs on the real DDL (no deleted_at column) and sorts by name', () => {
  assert.deepEqual(
    queryWorkspaces(appDb()).map((w) => ({ ...w })),
    [
      { id: 'w1', name: 'Acme', activeEnvironmentId: 'e1' },
      { id: 'w2', name: 'Zeta', activeEnvironmentId: null },
    ],
  );
});

test('find workspace by name is case-insensitive; unknown name is null', () => {
  const db = appDb();
  assert.equal(queryWorkspaceByName(db, 'acme')?.id, 'w1');
  assert.equal(queryWorkspaceByName(db, 'nope'), null);
});
