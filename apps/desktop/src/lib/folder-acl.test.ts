import { describe, expect, it } from 'vitest';

import { accessSummary, encodeEditors, isFolderLocked, lockedFolderIds, parseEditors, type FolderAclNode } from './folder-acl';

const ME = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';
const f = (id: string, parentId: string | null, editors?: string[] | null): FolderAclNode => ({ id, parentId, editors });

describe('parseEditors / encodeEditors', () => {
  it('parses a stored JSON list and treats anything odd as no rule', () => {
    expect(parseEditors(JSON.stringify([ME]))).toEqual([ME]);
    expect(parseEditors('[]')).toEqual([]);
    expect(parseEditors(null)).toBeNull();
    expect(parseEditors(undefined)).toBeNull();
    expect(parseEditors('not json')).toBeNull();
    expect(parseEditors('{"a":1}')).toBeNull();
    expect(parseEditors([ME, 5, null])).toEqual([ME]);
  });
  it('encodes a wire value for the column', () => {
    expect(encodeEditors([ME])).toBe(JSON.stringify([ME]));
    expect(encodeEditors([])).toBe('[]');
    expect(encodeEditors(null)).toBeNull();
    expect(encodeEditors('x')).toBeNull();
  });
});

describe('lockedFolderIds', () => {
  it('no rule anywhere: nothing is locked (fast path)', () => {
    expect(lockedFolderIds([f('a', null), f('b', 'a')], ME, false).size).toBe(0);
  });
  it('the OWNER is never locked', () => {
    expect(lockedFolderIds([f('a', null, [])], ME, true).size).toBe(0);
  });
  it('allowlist: listed members edit, others are locked; [] means owners only', () => {
    const folders = [f('a', null, [ME]), f('b', null, [OTHER]), f('c', null, [])];
    expect([...lockedFolderIds(folders, ME, false)].sort()).toEqual(['b', 'c']);
  });
  it('fail-closed chain: the user must be listed in EVERY restricted ancestor', () => {
    const folders = [f('root', null, [ME, OTHER]), f('mid', 'root', [OTHER]), f('leaf', 'mid'), f('side', 'root')];
    const locked = lockedFolderIds(folders, ME, false);
    expect([...locked].sort()).toEqual(['leaf', 'mid']);
    expect(lockedFolderIds(folders, OTHER, false).size).toBe(0);
  });
  it('a locked parent locks unrestricted children', () => {
    const locked = lockedFolderIds([f('p', null, [OTHER]), f('c', 'p'), f('g', 'c')], ME, false);
    expect([...locked].sort()).toEqual(['c', 'g', 'p']);
  });
  it('a signed-out/unknown user is locked wherever a rule exists', () => {
    expect([...lockedFolderIds([f('a', null, [ME]), f('b', null)], null, false)]).toEqual(['a']);
  });
  it('matches ids case-insensitively', () => {
    expect(lockedFolderIds([f('a', null, [ME.toUpperCase()])], ME, false).size).toBe(0);
  });
  it('a cycle or an over-deep chain fails closed and terminates', () => {
    expect([...lockedFolderIds([f('a', 'b', [ME]), f('b', 'a', [ME]), f('x', null, [OTHER])], ME, false)].sort()).toEqual(['a', 'b', 'x']);
    const chain: FolderAclNode[] = [f('n0', null, [OTHER])];
    for (let i = 1; i < 100; i++) chain.push(f(`n${i}`, `n${i - 1}`));
    expect(lockedFolderIds(chain, ME, false).has('n99')).toBe(true);
  });
});

describe('isFolderLocked / accessSummary', () => {
  it('root requests and unknown ids are never locked', () => {
    const locked = new Set(['a']);
    expect(isFolderLocked(locked, 'a')).toBe(true);
    expect(isFolderLocked(locked, 'b')).toBe(false);
    expect(isFolderLocked(locked, null)).toBe(false);
    expect(isFolderLocked(locked, undefined)).toBe(false);
  });
  it('summarises a rule', () => {
    expect(accessSummary(null)).toBe('none');
    expect(accessSummary([])).toBe('owners');
    expect(accessSummary([ME])).toBe('list');
  });
});
