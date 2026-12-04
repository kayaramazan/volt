import { describe, expect, it } from 'vitest';

import { ACCESS_COPY, ACCESS_MAX_EDITORS, editorsToSave, filterAccessMembers, nearestRuleAncestor, sameEditors, saveErrorText } from './folder-access';

describe('editorsToSave', () => {
  it('inherit removes the rule', () => {
    expect(editorsToSave('inherit', ['a', 'b'], new Set(['a']))).toBeNull();
  });
  it('restrict keeps only listed current members in member order; nobody = owners only', () => {
    expect(editorsToSave('restrict', ['a', 'b', 'c'], new Set(['c', 'a', 'gone']))).toEqual(['a', 'c']);
    expect(editorsToSave('restrict', ['a'], new Set())).toEqual([]);
  });
  it('caps at the server limit', () => {
    const ids = Array.from({ length: 150 }, (_, i) => `u${i}`);
    expect(editorsToSave('restrict', ids, new Set(ids))).toHaveLength(ACCESS_MAX_EDITORS);
  });
});

describe('sameEditors', () => {
  it('compares as sets, null equals only null', () => {
    expect(sameEditors(null, null)).toBe(true);
    expect(sameEditors(null, [])).toBe(false);
    expect(sameEditors(['a', 'b'], ['B', 'a'])).toBe(true);
    expect(sameEditors(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('filterAccessMembers', () => {
  const members = Array.from({ length: 120 }, (_, i) => ({ id: `u${i}`, name: i === 7 ? 'Ayse Yilmaz' : `Member ${i}` }));
  it('pages 50 at a time and reports the total', () => {
    const p = filterAccessMembers(members, '', 50);
    expect(p.rows).toHaveLength(50);
    expect(p.total).toBe(120);
    expect(filterAccessMembers(members, '', 100).rows).toHaveLength(100);
  });
  it('searches by name, case-insensitively', () => {
    expect(filterAccessMembers(members, 'ayse', 50)).toMatchObject({ total: 1 });
  });
});

describe('nearestRuleAncestor', () => {
  const folders = [
    { id: 'root', name: 'Root', parentId: null, editors: ['x'] },
    { id: 'mid', name: 'Mid', parentId: 'root', editors: null },
    { id: 'leaf', name: 'Leaf', parentId: 'mid', editors: null },
  ];
  it('finds the nearest restricted ancestor, not itself', () => {
    expect(nearestRuleAncestor('leaf', folders)).toBe('Root');
    expect(nearestRuleAncestor('root', folders)).toBeNull();
    expect(nearestRuleAncestor('nope', folders)).toBeNull();
  });
  it('survives a cycle', () => {
    expect(nearestRuleAncestor('a', [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }])).toBeNull();
  });
});

describe('saveErrorText', () => {
  it('maps the codes to copy', () => {
    expect(saveErrorText('OFFLINE')).toBe(ACCESS_COPY.offline);
    expect(saveErrorText('FORBIDDEN')).toBe(ACCESS_COPY.notOwner);
    expect(saveErrorText('PLAN_LIMIT')).toBe(ACCESS_COPY.upsell);
    expect(saveErrorText('ERROR')).toBe(ACCESS_COPY.saveError);
  });
});
