import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  REQUEST_GROUP_NAMES,
  changedGroups,
  editedAtFrom,
  groupHashes,
  hashGroup,
  legacyHashGroup,
  migrateChangeHistory,
  nextDirtyFields,
  overlapValues,
  parseDirtyFields,
  planRequestMerge,
  rebaseDirtyFields,
  serializeDirtyFields,
  type RequestCols,
} from './request-merge';
import type { ReadOnlyDb } from './readonly';

const base: RequestCols = {
  name: 'Get user',
  method: 'GET',
  url: 'https://api.test/users/:id?x=1',
  queryParams: JSON.stringify([{ key: 'x', value: '1', enabled: true }]),
  pathVariables: JSON.stringify([{ key: 'id', value: '7' }]),
  headers: JSON.stringify([{ key: 'Accept', value: 'json', enabled: true }]),
  bodyType: 'none',
  body: JSON.stringify({ type: 'none' }),
  auth: JSON.stringify({ type: 'none' }),
  preRequestScript: '',
  postResponseScript: '',
  description: '',
  examples: '[]',
};
const withCols = (over: Partial<RequestCols>): RequestCols => ({ ...base, ...over });

describe('field groups', () => {
  it('has the ten groups of the decision note; url, params and path variables are one group, bodyType and body another', () => {
    expect(REQUEST_GROUP_NAMES).toEqual([
      'name', 'method', 'address', 'headers', 'body', 'auth', 'preRequestScript', 'postResponseScript', 'description', 'examples',
    ]);
    expect(changedGroups(base, withCols({ queryParams: '[]' }))).toEqual(['address']);
    expect(changedGroups(base, withCols({ pathVariables: '[]' }))).toEqual(['address']);
    expect(changedGroups(base, withCols({ bodyType: 'json' }))).toEqual(['body']);
    expect(changedGroups(base, withCols({ name: 'X', headers: '[]', auth: '{"type":"bearer"}' }))).toEqual(['name', 'headers', 'auth']);
  });

  it('a full patch with equal values (even with JSON keys reordered, as Postgres jsonb does) changes nothing', () => {
    expect(changedGroups(base, { ...base })).toEqual([]);
    const reordered = withCols({ headers: JSON.stringify([{ enabled: true, value: 'json', key: 'Accept' }]) });
    expect(changedGroups(base, reordered)).toEqual([]);
    expect(hashGroup(base, 'headers')).toBe(hashGroup(reordered, 'headers'));
  });
});

describe('dirty_fields bookkeeping (updateRequest)', () => {
  it('a clean row starts a new list with the pre-edit value as base', () => {
    const d = nextDirtyFields(false, null, base, ['address']);
    expect(Object.keys(d!)).toEqual(['address']);
    expect(d!.address).toBe(hashGroup(base, 'address'));
  });

  it('a dirty row with a list adds groups and keeps the first base of a group', () => {
    const first = nextDirtyFields(false, null, base, ['address'])!;
    const edited = withCols({ url: 'https://api.test/v2' });
    const second = nextDirtyFields(true, first, edited, ['address', 'headers'])!;
    expect(second.address).toBe(first.address); // base from before the first edit
    expect(second.headers).toBe(hashGroup(edited, 'headers'));
  });

  it('a dirty row with NULL stays the whole row', () => {
    expect(nextDirtyFields(true, null, base, ['name'])).toBeNull();
  });

  it('round-trips; a bare array (minimal form) reads as groups with unknown base; junk reads as whole row', () => {
    const d = { name: 'abc', body: 'def' };
    expect(parseDirtyFields(serializeDirtyFields(d))).toEqual(d);
    expect(parseDirtyFields('["name","nope","headers"]')).toEqual({ name: '', headers: '' });
    expect(parseDirtyFields(null)).toBeNull();
    expect(parseDirtyFields('not json')).toBeNull();
    expect(serializeDirtyFields(null)).toBeNull();
  });
});

describe('planRequestMerge', () => {
  // Local device edited the URL (address); the teammate pushed first.
  const mine = withCols({ url: 'https://api.test/mine', queryParams: '[]' });
  const dirty = nextDirtyFields(false, null, base, ['address'])!;

  it('different groups: the teammate keeps their headers, I keep my URL, no overlap', () => {
    const theirs = withCols({ headers: JSON.stringify([{ key: 'X-Team', value: '1', enabled: true }]) });
    const p = planRequestMerge(mine, theirs, dirty);
    expect(p.cols.url).toBe('https://api.test/mine');
    expect(p.cols.queryParams).toBe('[]');
    expect(p.cols.headers).toBe(theirs.headers);
    expect(p.fromRemote).toEqual(['headers']);
    expect(p.overlap).toEqual([]);
    expect(Object.keys(p.dirtyFields)).toEqual(['address']);
  });

  it('same group, different values: mine is kept (later push wins) and it is an overlap', () => {
    const theirs = withCols({ url: 'https://api.test/theirs' });
    const p = planRequestMerge(mine, theirs, dirty);
    expect(p.cols.url).toBe('https://api.test/mine');
    expect(p.overlap).toEqual(['address']);
    expect(p.fromRemote).toEqual([]);
    // The base moves to their value: a second pull of the same row is no new overlap.
    const again = planRequestMerge(p.cols, theirs, p.dirtyFields);
    expect(again.overlap).toEqual([]);
  });

  it('same group changed to the same value on both sides: no overlap', () => {
    const p = planRequestMerge(mine, withCols({ url: mine.url, queryParams: mine.queryParams }), dirty);
    expect(p.overlap).toEqual([]);
  });

  it('teammate did not touch my group (theirs = base): no overlap, mine kept', () => {
    const theirs = withCols({ name: 'Renamed by teammate' });
    const p = planRequestMerge(mine, theirs, dirty);
    expect(p.overlap).toEqual([]);
    expect(p.cols.url).toBe(mine.url);
    expect(p.cols.name).toBe('Renamed by teammate');
  });

  it('jsonb key order in the pulled row is not mistaken for a teammate edit', () => {
    const theirs = withCols({ pathVariables: JSON.stringify([{ value: '7', key: 'id' }]), queryParams: JSON.stringify([{ enabled: true, value: '1', key: 'x' }]) });
    const p = planRequestMerge(mine, theirs, dirty);
    expect(p.overlap).toEqual([]);
  });

  it('my edit put back to the base: the teammate’s value is taken, the group leaves the list', () => {
    const reverted = { ...base };
    const theirs = withCols({ url: 'https://api.test/theirs' });
    const p = planRequestMerge(reverted, theirs, dirty);
    expect(p.cols.url).toBe('https://api.test/theirs');
    expect(p.overlap).toEqual([]);
    expect(p.dirtyFields).toEqual({});
  });

  it('unknown base (bare array form): any difference in a dirty group counts as overlap', () => {
    const p = planRequestMerge(mine, withCols({ name: 'other' }), { address: '' });
    expect(p.overlap).toEqual(['address']);
    expect(p.cols.name).toBe('other');
  });

  it('several groups: each one decided on its own', () => {
    const local = withCols({ url: 'https://api.test/mine', bodyType: 'json', body: '{"type":"json","raw":"{}"}' });
    const d = nextDirtyFields(false, null, base, ['address', 'body'])!;
    const theirs = withCols({ url: 'https://api.test/theirs', auth: '{"type":"bearer","token":"t"}', description: 'doc' });
    const p = planRequestMerge(local, theirs, d);
    expect(p.overlap).toEqual(['address']);
    expect(p.fromRemote.sort()).toEqual(['auth', 'description']);
    expect(p.cols.body).toBe(local.body);
    expect(p.cols.auth).toBe(theirs.auth);
  });

  it('overlapValues gives the teammate’s values of the overlapping groups, parsed', () => {
    const theirs = withCols({ url: 'https://api.test/theirs' });
    expect(overlapValues(theirs, ['address'])).toEqual({
      url: 'https://api.test/theirs',
      queryParams: [{ key: 'x', value: '1', enabled: true }],
      pathVariables: [{ key: 'id', value: '7' }],
    });
  });
});

describe('editedAtFrom', () => {
  it('reads ISO strings and epoch ms', () => {
    expect(editedAtFrom('2026-12-03T10:00:00.000Z')).toBe(Date.parse('2026-12-03T10:00:00.000Z'));
    expect(editedAtFrom(5)).toBe(5);
    expect(editedAtFrom('nope')).toBeNull();
    expect(editedAtFrom(undefined)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────
// Local migration on Node's built-in SQLite (better-sqlite3 is built for Electron)
// ─────────────────────────────────────────────────────────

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

describe('migrateChangeHistory', () => {
  let dir: string;
  let db: TestDb;
  const cols = (t: string) => (db.prepare(`PRAGMA table_info('${t}')`).all() as Array<{ name: string }>).map((c) => c.name);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-f4-'));
    db = new DatabaseSync(path.join(dir, 'volt.db'));
    db.exec(`
      CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
      INSERT INTO api_requests (id, workspace_id, name, dirty) VALUES ('r1', 'w', 'R', 1);
      INSERT INTO collections (id, workspace_id, name) VALUES ('c1', 'w', 'C');
    `);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('adds the nullable columns; existing rows read as whole-row dirty and no "last edited" data', () => {
    migrateChangeHistory(db as ReadOnlyDb);
    expect(cols('api_requests')).toEqual(expect.arrayContaining(['dirty_fields', 'updated_by', 'updated_by_name', 'edited_at']));
    expect(cols('collections')).toEqual(expect.arrayContaining(['updated_by', 'updated_by_name', 'edited_at']));
    expect(cols('collections')).not.toContain('dirty_fields');
    expect(db.prepare(`SELECT dirty_fields, updated_by, edited_at FROM api_requests WHERE id = 'r1'`).get()).toEqual({
      dirty_fields: null,
      updated_by: null,
      edited_at: null,
    });
  });

  it('is rerunnable: a second (and third) run changes nothing and keeps data', () => {
    migrateChangeHistory(db as ReadOnlyDb);
    db.exec(`UPDATE api_requests SET dirty_fields = '{"name":"x"}' WHERE id = 'r1'`);
    const before = cols('api_requests');
    migrateChangeHistory(db as ReadOnlyDb);
    migrateChangeHistory(db as ReadOnlyDb);
    expect(cols('api_requests')).toEqual(before);
    expect((db.prepare(`SELECT dirty_fields FROM api_requests WHERE id = 'r1'`).get() as { dirty_fields: string }).dirty_fields).toBe('{"name":"x"}');
  });

  it('rolls back as a whole when a step fails: no half-migrated table, and a later run completes', () => {
    // collections is missing: the third ALTER fails after api_requests got its columns.
    db.exec(`DROP TABLE collections`);
    expect(() => migrateChangeHistory(db as ReadOnlyDb)).toThrow();
    expect(cols('api_requests')).not.toContain('dirty_fields');
    expect(cols('api_requests')).not.toContain('updated_by');
    db.exec(`CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0)`);
    migrateChangeHistory(db as ReadOnlyDb);
    expect(cols('api_requests')).toContain('dirty_fields');
    expect(cols('collections')).toContain('edited_at');
  });
});

describe('64-bit base hash (F4-review DS1)', () => {
  it('is 16 hex and differs for different values', () => {
    const a = hashGroup(base, 'address');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(hashGroup(withCols({ url: 'https://api.test/other' }), 'address')).not.toBe(a);
  });

  it('an old 8-hex FNV base (row dirty at upgrade) is still read with the old hash', () => {
    const oldBase = legacyHashGroup(base, 'address');
    expect(oldBase).toMatch(/^[0-9a-f]{8}$/);
    const local = withCols({ url: 'https://api.test/mine' });
    const remote = withCols({ url: 'https://api.test/theirs' });
    const plan = planRequestMerge(local, remote, { address: oldBase });
    expect(plan.cols.url).toBe('https://api.test/mine');
    expect(plan.overlap).toEqual(['address']);
    expect(plan.dirtyFields.address).toBe(hashGroup(remote, 'address')); // moved to a 16-hex base
    // Old base, teammate did not touch the group: ours kept, not an overlap.
    const same = planRequestMerge(local, withCols({ name: 'Theirs' }), { address: oldBase });
    expect(same.cols.url).toBe('https://api.test/mine');
    expect(same.overlap).toEqual([]);
    expect(same.cols.name).toBe('Theirs');
    // Edited and put back with an old base: theirs taken.
    expect(planRequestMerge(base, remote, { address: oldBase }).cols.url).toBe('https://api.test/theirs');
  });
});

describe('rebaseDirtyFields after an ack that found the row edited meanwhile (F4-review DM1)', () => {
  const sentRow = withCols({ url: 'https://api.test/a1' });
  const sent = groupHashes(sentRow);

  it('drops a group still equal to what was sent and bases the rest on the sent value', () => {
    const now = withCols({ url: 'https://api.test/a1', headers: '[]' }); // headers edited during the push
    const current = { address: hashGroup(base, 'address'), headers: hashGroup(sentRow, 'headers') };
    expect(rebaseDirtyFields(current, now, sent)).toEqual({ headers: sent.headers });
  });

  it('a group edited again during the push keeps the sent value as its base', () => {
    const now = withCols({ url: 'https://api.test/a2' });
    expect(rebaseDirtyFields({ address: hashGroup(base, 'address') }, now, sent)).toEqual({ address: sent.address });
  });

  it('NULL (whole row) stays NULL; unlisted groups are not added', () => {
    expect(rebaseDirtyFields(null, sentRow, sent)).toBeNull();
    expect(rebaseDirtyFields({}, withCols({ name: 'x' }), sent)).toEqual({});
  });

  it('then a teammate change to the pushed group is taken, not an overlap', () => {
    const now = withCols({ url: 'https://api.test/a1', headers: '[]' });
    const dirty = rebaseDirtyFields({ address: hashGroup(base, 'address'), headers: sent.headers }, now, sent)!;
    const remote = withCols({ url: 'https://api.test/teammate' });
    const plan = planRequestMerge(now, remote, dirty);
    expect(plan.cols.url).toBe('https://api.test/teammate');
    expect(plan.cols.headers).toBe('[]');
    expect(plan.overlap).toEqual([]);
    expect(plan.fromRemote).toEqual(['address']);
  });
});

