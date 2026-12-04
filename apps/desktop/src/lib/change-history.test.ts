import { describe, expect, it } from 'vitest';

import {
  DIFF_BODY_CAP_BYTES,
  EMPTY_PAGER,
  HISTORY_MAX_ROWS,
  OFFLINE_RESTORE_TEXT,
  PLAN_RESTORE_TEXT,
  SECRET_TEXT,
  addPage,
  canLoadMore,
  capText,
  diffBlocks,
  entrySummary,
  isRecreate,
  RECREATED_TEXT,
  groupLabels,
  keepLongerTitle,
  keyedRows,
  lastEditedParts,
  listErrorRetryable,
  listErrorText,
  mergeRecordLabel,
  mergeReplacedGroups,
  mergedToastText,
  prependFresh,
  relativeAgo,
  restoreErrorText,
  restoreGate,
  retentionText,
  showRetention,
  stripMergeKeys,
  type HistoryEntry,
  type HistoryPage,
} from './change-history';

const entry = (rev: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  revision: String(rev),
  op: 'update',
  fields: ['url'],
  actor: { id: 'u2', name: 'Ayse' },
  at: '2026-12-03T10:00:00.000Z',
  ...over,
});
/** A page of `n` entries counting down from `top`. */
const page = (top: number, n: number, next: string | null, extra: Partial<HistoryPage> = {}): HistoryPage => ({
  entries: Array.from({ length: n }, (_, i) => entry(top - i)),
  nextCursor: next,
  ...extra,
});

describe('paging: 50 per page, Load more, at most 500 rows held', () => {
  it('first page, then Load more appends; retention line once the last page is in', () => {
    let s = addPage(EMPTY_PAGER, page(1000, 50, '951', { retentionDays: 30 }));
    expect(s.entries).toHaveLength(50);
    expect(canLoadMore(s)).toBe(true);
    expect(showRetention(s)).toBe(false);
    expect(s.retentionDays).toBe(30);
    s = addPage(s, page(950, 20, null));
    expect(s.entries).toHaveLength(70);
    expect(canLoadMore(s)).toBe(false);
    expect(showRetention(s)).toBe(true);
    expect(s.retentionDays).toBe(30); // kept when a later page omits it
  });

  it('stops at 500 rows: no Load more past the bound even if the server has more', () => {
    let s = EMPTY_PAGER;
    for (let p = 0; p < 10; p++) s = addPage(s, page(10_000 - p * 50, 50, String(10_000 - p * 50 - 50)));
    expect(s.entries).toHaveLength(HISTORY_MAX_ROWS);
    expect(s.capped).toBe(true);
    expect(canLoadMore(s)).toBe(false);
    expect(showRetention(s)).toBe(true);
    const again = addPage(s, page(9_400, 50, '9350'));
    expect(again.entries).toHaveLength(HISTORY_MAX_ROWS);
  });

  it('an overlapping page (rows shifted by a concurrent write) adds no duplicates', () => {
    const s = addPage(addPage(EMPTY_PAGER, page(100, 50, '51')), page(52, 50, '3'));
    const revs = s.entries.map((e) => e.revision);
    expect(new Set(revs).size).toBe(revs.length);
  });

  it('prependFresh (data:changed while open, after a restore) puts newer rows on top and keeps the bound', () => {
    const s = addPage(EMPTY_PAGER, page(100, 50, '51'));
    const t = prependFresh(s, page(102, 50, '53'));
    expect(t.entries.slice(0, 3).map((e) => e.revision)).toEqual(['102', '101', '100']);
    expect(t.entries).toHaveLength(52);
    expect(t.nextCursor).toBe('51');
    expect(prependFresh(t, page(102, 50, '53'))).toBe(t); // nothing new: same state
    let full = EMPTY_PAGER;
    for (let p = 0; p < 10; p++) full = addPage(full, page(10_000 - p * 50, 50, 'x'));
    const grown = prependFresh(full, page(10_002, 50, 'y'));
    expect(grown.entries).toHaveLength(HISTORY_MAX_ROWS);
    expect(grown.entries[0]!.revision).toBe('10002');
    expect(canLoadMore(grown)).toBe(false);
  });

  it('prependFresh with a gap larger than one page starts over from that page', () => {
    const s = addPage(EMPTY_PAGER, page(100, 50, '51'));
    const t = prependFresh(s, page(500, 50, '451'));
    expect(t.entries[0]!.revision).toBe('500');
    expect(t.entries).toHaveLength(50);
    expect(t.nextCursor).toBe('451');
  });
});

describe('"Keep history longer"', () => {
  it('personal Free and Pro only, with the F8 wording as tooltip', () => {
    expect(keepLongerTitle({ accountKind: 'user', plan: 'FREE' })).toBe('Upgrade in browser');
    expect(keepLongerTitle({ accountKind: 'user', plan: 'PRO' })).toBe('Manage plan in browser');
    expect(keepLongerTitle({ accountKind: 'user', plan: 'BUSINESS' })).toBeNull();
    expect(keepLongerTitle({ accountKind: 'org', plan: 'PRO' })).toBeNull();
    expect(keepLongerTitle({})).toBeNull();
  });
});

describe('list states', () => {
  it('copy per error and whether Try again helps', () => {
    expect(listErrorText('OFFLINE')).toBe('History needs an internet connection.');
    expect(listErrorText('UNSUPPORTED')).toBe("This server doesn't keep change history.");
    expect(listErrorText('ERROR')).toBe("Couldn't load history.");
    expect(listErrorRetryable('OFFLINE')).toBe(true);
    expect(listErrorRetryable('UNSUPPORTED')).toBe(false);
    expect(retentionText(7)).toBe('History is kept for 7 days on your plan.');
  });
});

describe('entry summary', () => {
  it('by operation and fields', () => {
    expect(entrySummary({ op: 'create', fields: [] })).toBe('Created');
    expect(entrySummary({ op: 'create', fields: ['name'] }, true)).toBe(RECREATED_TEXT);
    expect(entrySummary({ op: 'delete', fields: [] })).toBe('Deleted');
    expect(entrySummary({ op: 'restore', fields: ['url'] })).toBe('Restored an earlier version');
    expect(entrySummary({ op: 'update', fields: ['name'] })).toBe('Renamed');
    expect(entrySummary({ op: 'update', fields: ['collectionId', 'sortOrder'] })).toBe('Moved to another folder');
    expect(entrySummary({ op: 'update', fields: ['headers', 'bodyType', 'body'] })).toBe('Edited Headers, Body');
    expect(entrySummary({ op: 'update', fields: ['name', 'url', 'headers', 'auth', 'description'] })).toBe(
      'Edited Name, URL, Headers and 2 more',
    );
  });
});

describe('diff blocks', () => {
  it('scalar before/after; created has only After, deleted only Before', () => {
    expect(diffBlocks(['url'], { before: { url: 'a' }, after: { url: 'b' } })).toEqual([
      { kind: 'scalar', field: 'url', label: 'URL', before: 'a', after: 'b' },
    ]);
    expect(diffBlocks(['name'], { before: null, after: { name: 'n' } })[0]).toMatchObject({ before: undefined, after: 'n' });
    expect(diffBlocks(['name'], { before: { name: 'n' }, after: null })[0]).toMatchObject({ before: 'n', after: undefined });
  });

  it('auth never shows values', () => {
    const b = diffBlocks(['auth'], { before: { auth: { type: 'bearer', token: 'old-secret' } }, after: { auth: { type: 'bearer', token: 'new' } } });
    expect(b).toEqual([{ kind: 'note', field: 'auth', label: 'Auth', text: 'Auth changed' }]);
    expect(JSON.stringify(b)).not.toContain('old-secret');
  });

  it('headers / params: keyed rows (+ added, - removed, ~ changed, enabled toggles)', () => {
    const rows = keyedRows(
      [{ key: 'Accept', value: 'json' }, { key: 'X-Old', value: '1' }, { key: 'T', value: 'v', enabled: true }],
      [{ key: 'Accept', value: 'xml' }, { key: 'Authorization', value: 'Bearer x' }, { key: 'T', value: 'v', enabled: false }],
    );
    expect(rows).toEqual([
      { mark: '~', key: 'Accept', text: 'json -> xml' },
      { mark: '+', key: 'Authorization', text: 'Bearer x' },
      { mark: '~', key: 'T', text: 'enabled -> disabled' },
      { mark: '-', key: 'X-Old', text: '1' },
    ]);
  });

  it('secret variables print "Hidden (secret)" on both sides, the name still shows', () => {
    const rows = keyedRows([{ key: 'token', value: '', secret: true }], [{ key: 'token', value: 'leak?', secret: true }, { key: 'k', value: '' , secret: true }]);
    expect(rows).toEqual([{ mark: '+', key: 'k', text: SECRET_TEXT }]);
    const flip = keyedRows([{ key: 'p', value: 'plain' }], [{ key: 'p', value: '', secret: true }]);
    expect(flip).toEqual([{ mark: '~', key: 'p', text: `plain -> ${SECRET_TEXT}` }]);
  });

  it('body: code block (bodyType shown with it), omitted fields say so, examples as counts', () => {
    const b = diffBlocks(['bodyType', 'body', 'examples'], {
      before: { bodyType: 'none', body: { type: 'none' }, examples: [] },
      after: { bodyType: 'json', body: { type: 'json', raw: '{"a":1}' }, examples: [{}, {}] },
    });
    expect(b.map((x) => x.kind)).toEqual(['scalar', 'code', 'note']);
    expect(b[1]).toMatchObject({ kind: 'code', language: 'json', after: '{"a":1}' });
    expect(b[2]).toMatchObject({ text: '0 examples -> 2 examples' });
    expect(diffBlocks(['body'], { before: {}, after: {} }, ['body'])[0]).toMatchObject({ kind: 'note', text: "This value isn't kept in the history." });
  });

  it('server preview cut (truncated paths) and values not kept (unavailable)', () => {
    const b = diffBlocks(
      ['body', 'headers', 'variables'],
      { before: { body: '{"raw":"aaaa', headers: '[{"key"' }, after: { body: { type: 'none' }, headers: [] }, truncated: ['before.body', 'before.headers'], unavailable: ['variables'] },
    );
    expect(b[0]).toMatchObject({ kind: 'code', truncated: true, before: '{"raw":"aaaa' });
    expect(b[1]).toMatchObject({ kind: 'note', cut: true });
    expect(b[2]).toMatchObject({ kind: 'note', text: "This value isn't kept in the history." });
  });

  it('create lists every content field; moves show folder names', () => {
    const created = diffBlocks(['name'], { before: null, after: { name: 'n', url: 'u', sortOrder: 1 } });
    expect(created.map((x) => x.field)).toEqual(['name', 'url']);
    const moved = diffBlocks(['collectionId'], { before: { collectionId: 'c1' }, after: { collectionId: null } }, [], (id) => (id === 'c1' ? 'Users' : undefined));
    expect(moved[0]).toMatchObject({ label: 'Folder', before: 'Users', after: 'Top level' });
  });

  it('20 KB cap until Show all', () => {
    const big = 'x'.repeat(DIFF_BODY_CAP_BYTES + 10);
    expect(capText(big, false)).toEqual({ text: big.slice(0, DIFF_BODY_CAP_BYTES), truncated: true });
    expect(capText(big, true)).toEqual({ text: big, truncated: false });
    expect(capText('small', false).truncated).toBe(false);
  });
});

describe('restore gate (F4-03)', () => {
  it('viewer: no button; plan read-only and offline: disabled with the reason', () => {
    expect(restoreGate({ role: 'VIEWER' }, false)).toEqual({ kind: 'viewer' });
    expect(restoreGate({ role: 'EDITOR', planReadOnly: true }, false)).toEqual({ kind: 'disabled', text: PLAN_RESTORE_TEXT });
    expect(restoreGate({ role: 'OWNER' }, true)).toEqual({ kind: 'disabled', text: OFFLINE_RESTORE_TEXT });
    expect(restoreGate({ role: 'EDITOR' }, false)).toEqual({ kind: 'allowed' });
    expect(restoreGate(undefined, false)).toEqual({ kind: 'viewer' });
  });

  it('inline error texts incl. 409 and plan 402/403', () => {
    expect(restoreErrorText('CONFLICT')).toBe('This item changed while you were restoring. Refresh and try again.');
    expect(restoreErrorText('PLAN_READ_ONLY')).toBe(PLAN_RESTORE_TEXT);
    expect(restoreErrorText('PLAN_LIMIT', 'Your Free plan allows 50 requests.')).toBe('Your Free plan allows 50 requests.');
    expect(restoreErrorText('ERROR')).toBe("Couldn't restore this version. Try again.");
  });
});

describe('"Last edited by"', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  it('name and relative time; "you" for own edits; nothing when never synced or signed out', () => {
    const meta = { updatedBy: 'u2', updatedByName: 'Ayse', editedAt: now - 3 * 60_000 };
    expect(lastEditedParts(meta, 'u1', true, now)?.text).toBe('Last edited by Ayse · 3 min ago');
    expect(lastEditedParts({ ...meta, updatedBy: 'u1' }, 'u1', true, now)?.text).toBe('Last edited by you · 3 min ago');
    expect(lastEditedParts({ ...meta, updatedByName: null }, 'u1', true, now)?.name).toBe('a teammate');
    expect(lastEditedParts(meta, 'u1', false, now)).toBeNull();
    expect(lastEditedParts({ updatedBy: null, editedAt: null }, 'u1', true, now)).toBeNull();
  });
  it('relativeAgo', () => {
    expect(relativeAgo(now - 10_000, now)).toBe('just now');
    expect(relativeAgo(now - 2 * 3_600_000, now)).toBe('2 h ago');
    expect(relativeAgo(now - 3 * 86_400_000, now)).toBe('3 days ago');
  });
});

describe('"Merged" toast and the overlap record (F4-04)', () => {
  it('toast copy for one and several requests', () => {
    expect(mergedToastText({ count: 1, requestName: 'Get user', byName: 'Ayse' })).toBe(
      'Merged your changes with Ayse\'s edit to "Get user".',
    );
    expect(mergedToastText({ count: 1, requestName: 'Get user', byName: null })).toBe(
      'Merged your changes with a teammate\'s edit to "Get user".',
    );
    expect(mergedToastText({ count: 3, requestName: 'x', byName: 'A' })).toBe('Merged your changes on 3 requests.');
  });
  it('overlap record helpers', () => {
    const prev = { url: 'u', queryParams: [], pathVariables: [], _replaced: ['address'], _label: 'Get user' };
    expect(mergeReplacedGroups(prev)).toEqual(['address']);
    expect(mergeRecordLabel(prev)).toBe('Get user');
    expect(groupLabels(['address', 'headers'])).toBe('URL, Headers');
    expect(stripMergeKeys(prev)).toEqual({ url: 'u', queryParams: [], pathVariables: [] });
    expect(mergeReplacedGroups({ name: 'plain conflict' })).toBeNull();
  });
});

describe('isRecreate (undelete = create with previous values, F4-review.md)', () => {
  const list = [{ op: 'update' }, { op: 'create' }, { op: 'delete' }, { op: 'create' }] as const;
  it('a create with an older loaded entry is a re-create', () => {
    expect(isRecreate(list, 1, false)).toBe(true);
  });
  it('the oldest create is a fresh row unless more pages remain', () => {
    expect(isRecreate(list, 3, false)).toBe(false);
    expect(isRecreate(list, 3, true)).toBe(true);
  });
  it('non-create ops are never re-creates', () => {
    expect(isRecreate(list, 0, true)).toBe(false);
    expect(isRecreate(list, 2, true)).toBe(false);
    expect(isRecreate([], 0, true)).toBe(false);
  });
});
