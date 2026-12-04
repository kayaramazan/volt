import { describe, it, expect } from 'vitest';

import {
  CHANGE_BEFORE_MAX_BYTES,
  CONTENT_FIELDS,
  blankVariables,
  boundBefore,
  coalesce,
  deleteEntryFor,
  keepSecrets,
  entryFor,
  mergeWithinPush,
  retentionCutoff,
  secretFlips,
  type PendingEntry,
} from './change-log';

const req = (over: Record<string, unknown> = {}) => ({
  name: 'Get users',
  method: 'GET',
  url: 'https://a.test/users',
  headers: [{ key: 'Accept', value: 'json', enabled: true }],
  body: {},
  ...over,
});

describe('entryFor', () => {
  it('fresh create: before null, every written field listed', () => {
    const e = entryFor('request', null, req());
    expect(e).toMatchObject({ op: 'create', before: null, omitted: [] });
    expect(e!.fields).toEqual(['name', 'method', 'url', 'headers', 'body']);
  });

  it('stores only changed fields with their previous value', () => {
    const e = entryFor('request', { ...req(), revision: 3n, updatedBy: 'x', deletedAt: null }, req({ url: 'https://b.test' }));
    expect(e).toMatchObject({ op: 'update', fields: ['url'], before: { url: 'https://a.test/users' } });
  });

  it('identical write (key order differs inside JSON) makes no entry', () => {
    const existing = { ...req(), headers: [{ enabled: true, value: 'json', key: 'Accept' }], deletedAt: null };
    expect(entryFor('request', existing, req())).toBeNull();
  });

  it('bookkeeping columns never count', () => {
    const existing = { ...req(), revision: 1n, updatedAt: new Date(0), updatedBy: 'a', deletedAt: null };
    expect(entryFor('request', existing, { ...req(), revision: 2n, updatedBy: 'b' })).toBeNull();
  });

  it('undelete is a create that keeps a before ({} when nothing else changed)', () => {
    const e = entryFor('request', { ...req(), deletedAt: new Date() }, req());
    expect(e).toMatchObject({ op: 'create', fields: [], before: {} });
  });

  it('restore pushes get op = restore', () => {
    expect(entryFor('request', { ...req(), deletedAt: null }, req({ name: 'x' }), { restore: true })!.op).toBe('restore');
  });

  it('flip to secret blanks the old plaintext in before and reports the key', () => {
    const prev = [{ key: 'TOKEN', value: 'plain-1' }, { key: 'HOST', value: 'h' }];
    const next = [{ key: 'TOKEN', value: '', secret: true }, { key: 'HOST', value: 'h' }];
    const e = entryFor('environment', { name: 'E', variables: prev, deletedAt: null }, { name: 'E', variables: next });
    expect(e!.flipped).toEqual(['TOKEN']);
    expect(JSON.stringify(e!.before)).not.toContain('plain-1');
    expect((e!.before!.variables as Array<{ key: string; value: string }>)[1]!.value).toBe('h');
  });

  it('a field over the 256 KB cap is listed in omitted, not stored', () => {
    const big = 'x'.repeat(CHANGE_BEFORE_MAX_BYTES);
    const e = entryFor('request', { ...req({ body: { raw: big } }), deletedAt: null }, req({ name: 'n', body: { raw: 'small' } }));
    expect(e!.fields).toEqual(['name', 'body']);
    expect(e!.omitted).toEqual(['body']);
    expect(Object.keys(e!.before!)).toEqual(['name']);
  });
});

describe('deleteEntryFor', () => {
  it('live row: delete entry; already deleted: nothing', () => {
    expect(deleteEntryFor('collection', { deletedAt: null })).toMatchObject({ op: 'delete', fields: [], before: null });
    expect(deleteEntryFor('collection', { deletedAt: new Date() })).toBeNull();
  });
});

describe('boundBefore', () => {
  it('keeps fields in order until the cap', () => {
    const r = boundBefore({ a: 'x'.repeat(60), b: 'y'.repeat(60), c: 1 }, ['a', 'b', 'c'], [], 100);
    expect(Object.keys(r.before)).toEqual(['a', 'c']);
    expect(r.omitted).toEqual(['b']);
  });
});

describe('coalesce', () => {
  it('fields union; the older before wins per field', () => {
    const merged = coalesce(
      { fields: ['url'], before: { url: 'v1' }, omitted: [] },
      { fields: ['url', 'name'], before: { url: 'v2', name: 'n1' }, omitted: [], flipped: [] },
    );
    expect(merged).toEqual({ fields: ['url', 'name'], before: { url: 'v1', name: 'n1' }, omitted: [] });
  });

  it('an older omission wins over a newer value; a newer omission is kept for new fields', () => {
    const merged = coalesce(
      { fields: ['body'], before: {}, omitted: ['body'] },
      { fields: ['body', 'examples'], before: { body: 'b' }, omitted: ['examples'], flipped: [] },
    );
    expect(merged.before).toEqual({});
    expect(merged.omitted.sort()).toEqual(['body', 'examples']);
  });

  it('a flip in the newer change blanks the older plaintext kept in before', () => {
    const merged = coalesce(
      { fields: ['variables'], before: { variables: [{ key: 'K', value: 'old-plain' }] }, omitted: [] },
      { fields: ['variables'], before: { variables: [{ key: 'K', value: 'newer' }] }, omitted: [], flipped: ['K'] },
    );
    expect(JSON.stringify(merged)).not.toContain('old-plain');
  });
});

describe('mergeWithinPush', () => {
  const p = (over: Partial<PendingEntry>): PendingEntry => ({
    table: 'request',
    rowId: 'r1',
    revision: 1n,
    op: 'update',
    fields: [],
    before: {},
    omitted: [],
    flipped: [],
    ...over,
  });

  it('consecutive updates of one row become one entry at the later revision', () => {
    const out = mergeWithinPush([
      p({ fields: ['url'], before: { url: 'a' }, revision: 5n }),
      p({ rowId: 'r2', fields: ['name'], before: { name: 'x' }, revision: 6n }),
      p({ fields: ['url', 'name'], before: { url: 'b', name: 'n' }, revision: 7n }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ rowId: 'r1', revision: 7n, fields: ['url', 'name'], before: { url: 'a', name: 'n' } });
  });

  it('a delete after an update stays a separate entry', () => {
    expect(mergeWithinPush([p({ fields: ['url'] }), p({ op: 'delete', before: null, revision: 2n })])).toHaveLength(2);
  });
});

describe('helpers', () => {
  it('secretFlips: every key secret now and not secret before (blank, absent or plain), never one already secret', () => {
    expect(
      secretFlips(
        [{ key: 'A', value: 'v' }, { key: 'B', value: '' }, { key: 'C', value: 'x', secret: true }],
        [{ key: 'A', value: '', secret: true }, { key: 'B', value: '', secret: true }, { key: 'C', value: '', secret: true }, { key: 'D', value: '', secret: true }],
      ).sort(),
    ).toEqual(['A', 'B', 'D']);
    expect(secretFlips(undefined, [])).toEqual([]);
    expect(secretFlips([{ key: 'C', value: '', secret: true }], [{ key: 'C', value: '', secret: true }])).toEqual([]);
  });

  it('secretFlips (S9): a plain key with a value removed while a new secret key appears is purged too; a plain removal alone is not', () => {
    expect(secretFlips([{ key: 'OLD', value: 'tok' }, { key: 'keep', value: 'k' }], [{ key: 'NEW', value: '', secret: true }, { key: 'keep', value: 'k' }]).sort()).toEqual(['NEW', 'OLD']);
    expect(secretFlips([{ key: 'OLD', value: 'tok' }], [])).toEqual([]);
  });

  it('keepSecrets: a key secret now stays secret and blank in the restored list; others untouched', () => {
    expect(
      keepSecrets(
        [{ key: 'k', value: '', secret: false }, { key: 'p', value: 'v' }],
        [{ key: 'k', value: '', secret: true }, { key: 'p', value: 'w' }],
      ),
    ).toEqual([{ key: 'k', value: '', secret: true }, { key: 'p', value: 'v' }]);
    expect(keepSecrets(undefined, [])).toBeUndefined();
  });

  it('blankVariables does not touch the input', () => {
    const vars = [{ key: 'A', value: 'v' }];
    expect(blankVariables(vars, ['A'])).toEqual([{ key: 'A', value: '' }]);
    expect(vars[0]!.value).toBe('v');
  });

  it('retentionCutoff subtracts whole days', () => {
    const now = new Date('2026-12-31T00:00:00Z');
    expect(retentionCutoff(30, now).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('content fields exclude bookkeeping and history', () => {
    expect(Object.keys(CONTENT_FIELDS).sort()).toEqual(['chain_board', 'collection', 'environment', 'globals', 'request']);
    for (const f of Object.values(CONTENT_FIELDS).flat()) expect(['revision', 'deletedAt', 'updatedBy']).not.toContain(f);
  });
});
