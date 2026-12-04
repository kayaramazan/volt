import { describe, expect, it } from 'vitest';

import { migrateForkId, parseForkId } from './fork-column';

type Row = Record<string, unknown>;
interface Sqlite {
  DatabaseSync: new (p: string) => { exec(s: string): unknown; prepare(s: string): { all(...a: unknown[]): Row[]; run(...a: unknown[]): unknown } };
}
const { DatabaseSync } = (process as unknown as { getBuiltinModule: (id: string) => Sqlite }).getBuiltinModule('node:sqlite');

describe('migrateForkId', () => {
  it('adds the nullable column once; rerunnable; existing rows stay NULL', () => {
    const d = new DatabaseSync(':memory:');
    d.exec(`CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL)`);
    d.prepare(`INSERT INTO collections (id, workspace_id) VALUES ('a', 'w')`).run();
    migrateForkId(d);
    migrateForkId(d);
    const cols = d.prepare(`PRAGMA table_info('collections')`).all().map((c) => c.name);
    expect(cols.filter((c) => c === 'fork_id')).toHaveLength(1);
    expect(d.prepare(`SELECT fork_id FROM collections WHERE id = 'a'`).all()[0]!.fork_id).toBeNull();
  });
});

describe('parseForkId', () => {
  it('keeps a uuid, anything else is not a fork', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(parseForkId(id)).toBe(id);
    expect(parseForkId(null)).toBeNull();
    expect(parseForkId(undefined)).toBeNull();
    expect(parseForkId('nope')).toBeNull();
    expect(parseForkId(5)).toBeNull();
  });
});
