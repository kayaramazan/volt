// F3-00: the generic registry path on a real SQLite (node:sqlite), with the
// globals descriptor as the first user.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WORKSPACE_GLOBALS_DDL, effectiveGlobals, readWorkspaceGlobals, setLocalGlobal } from '../db/globals';
import { CHAIN_BOARDS_DDL } from '../db/chain-boards';
import { READ_ONLY_TABLES, discardLocalChangesTx, migrateWorkspaceRole } from '../db/readonly';
import { VARIABLE_LOCAL_DDL, type LocalSqlDb } from '../db/variable-local';
import {
  SYNC_REGISTRY,
  ackDoc,
  applyPulledDoc,
  countDirtyDocs,
  descriptorFor,
  globalsDescriptor,
  listDirtyDocs,
  pullTables,
  type LocalSyncRow,
} from './registry';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface Db extends LocalSqlDb {
  close(): void;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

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
  db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'A'), (?, 'B')`).run(A, B);
});
afterEach(() => db.close());

const insertRow = (id: string, ws: string, variables: unknown[], dirty: 0 | 1, rev = '0', updatedAt = 1) =>
  db
    .prepare(
      `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(id, ws, JSON.stringify(variables), dirty, rev, updatedAt);
const get = (id: string) =>
  db.prepare(`SELECT * FROM workspace_globals WHERE id = ?`).get(id) as LocalSyncRow | undefined;

describe('registry wiring', () => {
  it('every registry table has read-only triggers and is pulled', () => {
    for (const d of SYNC_REGISTRY) {
      expect(READ_ONLY_TABLES as readonly string[]).toContain(d.local);
      expect(pullTables()).toContain(d.table);
    }
    expect(pullTables()).toEqual(['collection', 'request', 'environment', 'globals', 'chain_board']);
    expect(descriptorFor('globals')).toBe(globalsDescriptor);
    expect(descriptorFor('chain_board')?.local).toBe('chain_boards'); // F3-02
  });

  it('toWire shares variables: secret values blanked, localValue dropped', () => {
    insertRow(A, A, [
      { key: 'token', value: 'PLAINTEXT', secret: true, localValue: 'L' },
      { key: 'host', value: 'h', localValue: 'L2' },
    ], 1);
    const wire = JSON.stringify(globalsDescriptor.toWire(get(A)!));
    expect(wire).not.toMatch(/PLAINTEXT|localValue|"L"|L2/);
    expect(JSON.parse(wire)).toEqual({
      id: A,
      variables: [{ key: 'token', value: '', secret: true }, { key: 'host', value: 'h' }],
    });
    expect(globalsDescriptor.label(get(A)!)).toBe('Globals');
  });
});

describe('dirty bookkeeping', () => {
  it('lists and counts dirty rows per workspace; ack clears dirty only for the sent version', () => {
    insertRow(A, A, [{ key: 'k', value: 'v' }], 1, '0', 10);
    insertRow(B, B, [], 0, '3');
    expect(listDirtyDocs(db, A).map((x) => [x.desc.table, x.row.id])).toEqual([['globals', A]]);
    expect(countDirtyDocs(db, A)).toBe(1);
    expect(countDirtyDocs(db, B)).toBe(0);

    // Edited while the push was in flight: revision stored, still dirty.
    expect(ackDoc(db, { table: 'globals', rowId: A, revision: '5', updatedAt: 9 })).toBe(true);
    expect(get(A)).toMatchObject({ dirty: 1, remote_revision: '5' });
    ackDoc(db, { table: 'globals', rowId: A, revision: '6', updatedAt: 10 });
    expect(get(A)).toMatchObject({ dirty: 0, remote_revision: '6' });
    expect(ackDoc(db, { table: 'collection', rowId: A, revision: '1' })).toBe(false);
  });

  it('discard: a never-synced globals row is hard-deleted, a synced one only loses dirty', () => {
    insertRow(A, A, [{ key: 'k', value: 'v' }], 1, '0');
    insertRow(B, B, [{ key: 'k', value: 'v' }], 1, '7');
    discardLocalChangesTx(db, A);
    discardLocalChangesTx(db, B);
    expect(get(A)).toBeUndefined();
    expect(get(B)).toMatchObject({ dirty: 0, remote_revision: '7' });
  });
});

describe('applyPulledDoc', () => {
  it('a pulled row is inserted clean with its revision', () => {
    const r = applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '4',
      data: { id: A, variables: [{ key: 'host', value: 'team.test' }] },
    });
    expect(r.conflict).toBeNull();
    expect(get(A)).toMatchObject({ workspace_id: A, dirty: 0, remote_revision: '4', deleted_at: null });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ host: 'team.test' });
  });

  it('a dirty local row hit by a pull records a conflict with its wire form, then takes the incoming row', () => {
    insertRow(A, A, [{ key: 'mine', value: '1' }, { key: 's', value: 'LEAK', secret: true }], 1);
    const r = applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '8',
      data: { id: A, variables: [{ key: 'theirs', value: '2' }] },
    });
    expect(r.conflict?.previousState).toEqual({
      id: A,
      variables: [{ key: 'mine', value: '1' }, { key: 's', value: '', secret: true }],
    });
    expect(get(A)).toMatchObject({ dirty: 0, remote_revision: '8' });
    expect(JSON.parse(get(A)!.variables as string)).toEqual([{ key: 'theirs', value: '2' }]);
  });

  it('a pull never destroys a local secret, and device-only keys stay', () => {
    // Pre-scrub plaintext in the local JSON, no local entry yet.
    insertRow(A, A, [{ key: 'token', value: 'OLD-PLAIN', secret: true }], 0, '2');
    setLocalGlobal(db, A, 'scratch', 'keep');
    applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '3',
      data: { id: A, variables: [{ key: 'token', value: '', secret: true }] },
    });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ token: 'OLD-PLAIN', scratch: 'keep' });
    // A second pull with the key gone keeps the device-only values too.
    applyPulledDoc(db, A, { op: 'upsert', table: 'globals', rowId: A, revision: '4', data: { id: A, variables: [] } });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({ token: 'OLD-PLAIN', scratch: 'keep' });
  });

  it('absent `variables` keeps the stored list; delete is a clean soft delete', () => {
    insertRow(A, A, [{ key: 'k', value: 'v' }], 0, '2');
    applyPulledDoc(db, A, { op: 'upsert', table: 'globals', rowId: A, revision: '3', data: { id: A } });
    expect(JSON.parse(get(A)!.variables as string)).toEqual([{ key: 'k', value: 'v' }]);
    applyPulledDoc(db, A, { op: 'delete', table: 'globals', rowId: A, revision: '5' }, 99);
    expect(get(A)).toMatchObject({ deleted_at: 99, dirty: 0, remote_revision: '5' });
    expect(effectiveGlobals(readWorkspaceGlobals(db, A))).toEqual({});
  });

  it('a row of another workspace or an unknown table is skipped', () => {
    insertRow(A, A, [{ key: 'k', value: 'a' }], 0, '2');
    const r = applyPulledDoc(db, B, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '9',
      data: { id: A, variables: [] },
    });
    expect(r.conflict).toBeNull();
    expect(get(A)).toMatchObject({ workspace_id: A, remote_revision: '2' });
    expect(applyPulledDoc(db, A, { op: 'upsert', table: 'mocks' as never, rowId: B, revision: '1', data: {} })).toEqual({
      conflict: null,
    });
  });

  it('pulls are allowed in a viewer workspace (dirty = 0)', () => {
    db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(A);
    applyPulledDoc(db, A, {
      op: 'upsert',
      table: 'globals',
      rowId: A,
      revision: '1',
      data: { id: A, variables: [{ key: 'k', value: 'v' }] },
    });
    expect(get(A)).toMatchObject({ dirty: 0 });
  });
});
