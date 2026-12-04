import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChainSummary } from '@volt/shared';

import {
  PAGE_SIZE,
  chainIdsInFolder,
  folderNames,
  groupChains,
  normalizeFolder,
  pageGroups,
  readCollapsed,
  writeCollapsed,
} from './groups';

const c = (id: string, name: string, folder?: string | null): ChainSummary => ({
  id,
  workspaceId: 'w',
  name,
  updatedAt: 1,
  nodeCount: 1,
  edgeCount: 0,
  folder,
});

const sample = [
  c('1', 'beta', 'Payments'),
  c('2', 'Alpha', 'Payments'),
  c('3', 'zed'),
  c('4', 'Auth flow', 'auth'),
  c('5', 'login', '  '),
];

describe('groupChains', () => {
  it('groups by folder, sorts groups and chains by name, ungrouped last', () => {
    const g = groupChains(sample);
    expect(g.groups.map((x) => x.name)).toEqual(['auth', 'Payments']);
    expect(g.groups[1]!.chains.map((x) => x.name)).toEqual(['Alpha', 'beta']);
    expect(g.ungrouped.map((x) => x.name)).toEqual(['login', 'zed']);
    expect(g.count).toBe(5);
  });

  it('filters by chain name or group name', () => {
    expect(groupChains(sample, 'ALP').count).toBe(1);
    const byGroup = groupChains(sample, 'pay');
    expect(byGroup.groups).toHaveLength(1);
    expect(byGroup.groups[0]!.chains).toHaveLength(2);
    expect(groupChains(sample, 'nothing').count).toBe(0);
  });

  it('has no groups when nothing is grouped', () => {
    const g = groupChains([c('1', 'b'), c('2', 'a')]);
    expect(g.groups).toEqual([]);
    expect(g.ungrouped.map((x) => x.name)).toEqual(['a', 'b']);
  });
});

describe('group helpers', () => {
  it('lists folder names and the ids a group rename or ungroup touches', () => {
    expect(folderNames(sample)).toEqual(['auth', 'Payments']);
    expect(chainIdsInFolder(sample, 'Payments').sort()).toEqual(['1', '2']);
    expect(chainIdsInFolder(sample, 'none')).toEqual([]);
  });

  it('normalizes folder names', () => {
    expect(normalizeFolder('  QA ')).toBe('QA');
    expect(normalizeFolder('')).toBeNull();
    expect(normalizeFolder(null)).toBeNull();
    expect(normalizeFolder('x'.repeat(101))).toBeNull();
  });

  it('pages by chain count across groups', () => {
    const many = Array.from({ length: 120 }, (_, i) => c(`i${i}`, `n${String(i).padStart(3, '0')}`, i % 2 ? 'odd' : null));
    const page = pageGroups(groupChains(many), PAGE_SIZE);
    const shown = page.groups.reduce((n, g) => n + g.chains.length, page.ungrouped.length);
    expect(shown).toBe(PAGE_SIZE);
    expect(page.count).toBe(120);
  });
});

describe('collapse state', () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });

  it('persists per workspace and drops groups that no longer exist', () => {
    writeCollapsed('w1', new Set(['a', 'gone']), ['a', 'b']);
    expect([...readCollapsed('w1')]).toEqual(['a']);
    expect(readCollapsed('w2').size).toBe(0);
    writeCollapsed('w1', new Set(), ['a']);
    expect(localStorage.getItem('volt:chain-groups-collapsed:w1')).toBeNull();
  });

  it('survives corrupt storage', () => {
    localStorage.setItem('volt:chain-groups-collapsed:w1', '{oops');
    expect(readCollapsed('w1').size).toBe(0);
  });
});
