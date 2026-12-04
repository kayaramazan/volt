import { describe, expect, it } from 'vitest';

import { applyEditorsBackfill, folderAclHonoured, migrateFolderEditors } from './folder-acl';

type Row = Record<string, unknown>;
interface Sqlite {
  DatabaseSync: new (p: string) => { exec(s: string): unknown; prepare(s: string): { all(...a: unknown[]): Row[]; run(...a: unknown[]): unknown } };
}
const { DatabaseSync } = (process as unknown as { getBuiltinModule: (id: string) => Sqlite }).getBuiltinModule('node:sqlite');

function db() {
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'C', dirty INTEGER NOT NULL DEFAULT 0)`);
  return d;
}

describe('migrateFolderEditors', () => {
  it('adds the nullable column once; rerunnable; existing rows stay NULL', () => {
    const d = db();
    d.prepare(`INSERT INTO collections (id, workspace_id) VALUES ('a', 'w')`).run();
    migrateFolderEditors(d);
    migrateFolderEditors(d);
    const cols = d.prepare(`PRAGMA table_info('collections')`).all().map((c) => c.name);
    expect(cols.filter((c) => c === 'editors')).toHaveLength(1);
    expect(d.prepare(`SELECT editors FROM collections WHERE id = 'a'`).all()[0]!.editors).toBeNull();
  });
});

describe('folderAclHonoured', () => {
  it('only from backend version 4 on', () => {
    expect(folderAclHonoured(null)).toBe(false);
    expect(folderAclHonoured('1')).toBe(false);
    expect(folderAclHonoured('3')).toBe(false);
    expect(folderAclHonoured('4')).toBe(true);
    expect(folderAclHonoured('5')).toBe(true);
    expect(folderAclHonoured('x')).toBe(false);
  });
});

describe('applyEditorsBackfill', () => {
  it('sets only the editors column, in this workspace, never touching dirty state', () => {
    const d = db();
    migrateFolderEditors(d);
    d.exec(`INSERT INTO collections (id, workspace_id, name, dirty) VALUES ('a','w','mine',1), ('b','w','B',0), ('c','other','C',0)`);
    const n = applyEditorsBackfill(d, 'w', [
      { op: 'upsert', table: 'collection', rowId: 'a', data: { editors: ['u1'] } },
      { op: 'upsert', table: 'collection', rowId: 'b', data: { editors: null } },
      { op: 'upsert', table: 'collection', rowId: 'c', data: { editors: ['u9'] } },
      { op: 'delete', table: 'collection', rowId: 'b' },
      { op: 'upsert', table: 'request', rowId: 'a', data: { editors: ['x'] } },
    ]);
    expect(n).toBe(3);
    const rows = Object.fromEntries(d.prepare(`SELECT id, name, dirty, editors FROM collections`).all().map((r) => [r.id, r]));
    expect(rows.a).toMatchObject({ name: 'mine', dirty: 1, editors: JSON.stringify(['u1']) });
    expect(rows.b!.editors).toBeNull();
    expect(rows.c!.editors).toBeNull(); // another workspace's row is not touched
  });
});
