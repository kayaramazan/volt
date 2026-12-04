import { describe, expect, it } from 'vitest';

import { notificationText } from '@/lib/collab';
import {
  FORK_COPY,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  canMerge,
  conflictBlocks,
  directionAllowed,
  flattenPreview,
  forkErrorText,
  forkTargets,
  layoutEntries,
  mergeErrorText,
  needsRefresh,
  parseRefused,
  pickKey,
  refusalText,
  resolutionsFor,
  sectionOf,
  statusLine,
  unresolvedCount,
  visibleRange,
  withAllPicks,
  withPick,
} from '@/lib/fork';
import type { PreviewRow } from '@/lib/fork-types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, status: PreviewRow['status'], conflicts: string[] = [], groups: string[] = []): PreviewRow => ({
  rowId: id(n),
  table: 'request',
  name: `r${n}`,
  status,
  groups,
  conflicts,
});

describe('sections', () => {
  it('conflict rows go to Conflicts; a conflict status without groups is a change', () => {
    expect(sectionOf(row(1, 'changed', ['headers']))).toBe('conflicts');
    expect(sectionOf(row(2, 'conflict'))).toBe('changed');
    expect(sectionOf(row(3, 'added'))).toBe('added');
  });

  it('flattens in a stable order with a header per non-empty section', () => {
    const flat = flattenPreview([row(1, 'deleted'), row(2, 'added'), row(3, 'changed', ['name']), row(4, 'added')]);
    expect(flat.map((e) => (e.kind === 'header' ? `H:${e.section}:${e.count}` : e.row.name))).toEqual([
      'H:conflicts:1',
      'r3',
      'H:added:2',
      'r2',
      'r4',
      'H:deleted:1',
      'r1',
    ]);
  });

  it('never lists more than 500 rows', () => {
    const rows = Array.from({ length: 600 }, (_, i) => row(i + 1, 'changed'));
    expect(flattenPreview(rows).filter((e) => e.kind === 'row')).toHaveLength(500);
  });
});

describe('conflict picks', () => {
  const rows = [row(1, 'changed', ['headers', 'body']), row(2, 'added'), row(3, 'conflict', ['_row'])];
  it('merge stays disabled until every conflict group has a pick', () => {
    let picks = new Map<string, 'fork' | 'source'>();
    expect(unresolvedCount(rows, picks)).toBe(3);
    expect(canMerge(rows, picks)).toBe(false);
    picks = withPick(picks, id(1), 'headers', 'fork');
    picks = withPick(picks, id(1), 'body', 'source');
    expect(canMerge(rows, picks)).toBe(false);
    picks = withPick(picks, id(3), '_row', 'source');
    expect(unresolvedCount(rows, picks)).toBe(0);
    expect(canMerge(rows, picks)).toBe(true);
  });

  it('an empty preview is not mergeable', () => {
    expect(canMerge([], new Map())).toBe(false);
  });

  it('rows without conflicts need no picks', () => {
    expect(canMerge([row(1, 'added'), row(2, 'deleted')], new Map())).toBe(true);
  });

  it('bulk pick and wire resolutions cover only conflict groups of this preview', () => {
    const all = withAllPicks(rows, new Map([[pickKey('stale-row', 'name'), 'fork' as const]]), 'source');
    expect(unresolvedCount(rows, all)).toBe(0);
    const res = resolutionsFor(rows, all);
    expect(res).toHaveLength(3);
    expect(res.every((r) => r.pick === 'source')).toBe(true);
    expect(res.some((r) => r.rowId === 'stale-row')).toBe(false);
  });
});

describe('status and permissions', () => {
  it('status line', () => {
    expect(statusLine({ behind: 3, ahead: 0, detached: false })).toBe('Behind by 3 changes');
    expect(statusLine({ behind: 1, ahead: 2, detached: false })).toBe('Behind by 1 change, Ahead by 2 changes');
    expect(statusLine({ behind: 0, ahead: 0, detached: false })).toBe('Up to date');
    expect(statusLine({ behind: 5, ahead: 5, detached: true })).toBe(FORK_COPY.detached);
  });

  it('merging back needs edit access to a known source', () => {
    expect(directionAllowed('fromSource', 'VIEWER', true)).toBe(true);
    expect(directionAllowed('toSource', 'VIEWER', true)).toBe(false);
    expect(directionAllowed('toSource', 'EDITOR', true)).toBe(true);
    expect(directionAllowed('toSource', 'OWNER', true)).toBe(true);
    expect(directionAllowed('toSource', null, true)).toBe(true); // personal workspace you own
    expect(directionAllowed('toSource', 'EDITOR', false)).toBe(false);
  });

  it('fork targets: team workspaces you can edit, never the source or a personal one', () => {
    const list = [
      { id: 'a', name: 'Zed', role: 'EDITOR', ownerTeamId: 't' },
      { id: 'b', name: 'Alpha', role: 'OWNER', ownerTeamId: 't' },
      { id: 'c', name: 'Viewer', role: 'VIEWER', ownerTeamId: 't' },
      { id: 'd', name: 'Personal', role: null, ownerTeamId: null },
      { id: 'src', name: 'Source', role: 'OWNER', ownerTeamId: 't' },
      { id: 'e', name: 'Plan', role: 'EDITOR', ownerTeamId: 't', planReadOnly: true },
      { id: 'f', name: 'Local', role: 'EDITOR', ownerTeamId: 't', localOnly: true },
    ];
    expect(forkTargets(list, 'src').map((w) => w.id)).toEqual(['b', 'a']);
  });
});

describe('error text', () => {
  it('fork errors name the cap or the plan', () => {
    expect(forkErrorText('PLAN_LIMIT')).toBe(FORK_COPY.businessOnly);
    expect(forkErrorText('FORK_CAP')).toContain('20 forks');
    expect(forkErrorText('TOO_LARGE_TO_FORK')).toContain('2,000');
    expect(forkErrorText('WRONG_COMPANY')).toContain('same company');
    expect(forkErrorText('ERROR')).toBe(FORK_COPY.forkFailed);
  });

  it('merge errors: stale refreshes, too large says subfolder, nothing-changed fallback', () => {
    expect(mergeErrorText('MERGE_STALE')).toBe(FORK_COPY.stale);
    expect(needsRefresh('MERGE_STALE')).toBe(true);
    expect(needsRefresh('ERROR')).toBe(false);
    expect(mergeErrorText('MERGE_TOO_LARGE')).toMatch(/subfolder/);
    expect(mergeErrorText('ROOT_DELETED')).toBe("This fork's folder was deleted; it can't be merged.");
    expect(forkErrorText('ROOT_DELETED')).toBe("This fork's folder was deleted; it can't be merged.");
    expect(mergeErrorText('RATE_LIMITED')).toBe('Too many requests, try again in a minute.');
    expect(mergeErrorText('ERROR')).toBe(FORK_COPY.mergeFailed);
    expect(mergeErrorText('REFUSED')).toBe(FORK_COPY.refused);
  });

  it('refusals read as the folder lock or a plan cap', () => {
    expect(refusalText({ reason: 'FOLDER_READ_ONLY' })).toMatch(/locked/);
    expect(refusalText({ reason: 'plan limit' })).toMatch(/plan limit/i);
    expect(refusalText({})).toBe('Not allowed.');
    expect(refusalText({ limit: 'FOLDER_READ_ONLY' })).toMatch(/locked/);
    expect(refusalText({ limit: 'requests', max: 50 })).toBe('Over a plan limit (50).');
  });

  it('parseRefused is tolerant and bounded', () => {
    expect(parseRefused(null)).toEqual([]);
    expect(parseRefused({ refused: 'x' })).toEqual([]);
    expect(parseRefused({ details: { refused: [{ table: 'request', rowId: 'r', limit: 'folderReadOnly', max: 0 }] } })).toEqual([{ table: 'request', rowId: 'r', limit: 'folderReadOnly', max: 0 }]);
    expect(refusalText({ limit: 'folderReadOnly', max: 0 })).toMatch(/locked/);
    expect(parseRefused({ error: { details: { refused: [{ rowId: 'r', reason: 'x', extra: 1 }, 5] } } })).toEqual([{ rowId: 'r', reason: 'x' }]);
    expect(parseRefused({ refused: [{ table: 'request', rowId: 'r', limit: 'requests', max: 50 }] })).toEqual([{ table: 'request', rowId: 'r', limit: 'requests', max: 50 }]);
    expect(parseRefused({ refused: Array.from({ length: 50 }, () => ({ reason: 'x' })) })).toHaveLength(20);
  });
});

describe('conflict blocks (F4 diff view)', () => {
  const diff = {
    rowId: id(1),
    table: 'request' as const,
    name: 'r1',
    deletedOn: null,
    groups: [
      { group: 'address', source: { url: 'https://a.test', queryParams: [], pathVariables: [] }, fork: { url: 'https://b.test', queryParams: [], pathVariables: [] } },
      { group: 'name', source: { name: 'One' }, fork: { name: 'Two' } },
    ],
  };
  it('shows source as before and fork as after', () => {
    const blocks = conflictBlocks(diff, 'name');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'scalar', field: 'name', before: 'One', after: 'Two' });
    const addr = conflictBlocks(diff, 'address').find((b) => b.field === 'url');
    expect(addr).toMatchObject({ before: 'https://a.test', after: 'https://b.test' });
  });
  it('delete versus change names the side that deleted', () => {
    const b = conflictBlocks({ ...diff, groups: [], deletedOn: 'fork' }, '_row');
    expect(b[0]).toMatchObject({ kind: 'note' });
    expect((b[0] as { text: string }).text).toContain('Deleted in the fork');
  });
  it('an unknown group yields nothing', () => {
    expect(conflictBlocks(diff, 'headers')).toEqual([]);
  });
});

describe('windowing', () => {
  const entries = flattenPreview(Array.from({ length: 500 }, (_, i) => row(i + 1, 'changed')));
  it('lays out headers and rows, with the expanded row taller', () => {
    const l = layoutEntries(entries, null, 0);
    expect(l.heights[0]).toBe(HEADER_HEIGHT);
    expect(l.heights[1]).toBe(ROW_HEIGHT);
    expect(l.total).toBe(HEADER_HEIGHT + 500 * ROW_HEIGHT);
    const open = layoutEntries(entries, entries[1]!.key, 100);
    expect(open.total).toBe(l.total + 100);
    expect(open.tops[2]).toBe(l.tops[2]! + 100);
  });

  it('renders only a slice of a 500-row list', () => {
    const l = layoutEntries(entries, null, 0);
    const [s, e] = visibleRange(l, 0, 288);
    expect(s).toBe(0);
    expect(e).toBeLessThan(25);
    const [s2, e2] = visibleRange(l, 10_000, 288);
    expect(s2).toBeGreaterThan(200);
    expect(e2 - s2).toBeLessThan(30);
  });

  it('empty list', () => {
    expect(visibleRange(layoutEntries([], null, 0), 0, 288)).toEqual([0, 0]);
  });
});

describe('docs_offline notification', () => {
  it('reads as the page going offline because of the plan', () => {
    const t = notificationText({ kind: 'docs_offline', actor: null, excerpt: 'Pet API' }, 'Pets');
    expect(t).toBe('The public page "Pet API" is offline because of your plan.');
  });
});
