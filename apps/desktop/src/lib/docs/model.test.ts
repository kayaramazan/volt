import { describe, expect, it } from 'vitest';
import { buildDocsModel, filterDocsNodes, folderChainIds } from './model';

const cols = [
  { id: 'root', parentId: null, name: 'Root', sortOrder: 0 },
  { id: 'b', parentId: 'root', name: 'B', sortOrder: 2 },
  { id: 'a', parentId: 'root', name: 'A', sortOrder: 1 },
  { id: 'a1', parentId: 'a', name: 'A1', sortOrder: 0 },
  { id: 'other', parentId: null, name: 'Other' },
];
const reqs = [
  { id: 'r2', collectionId: 'root', name: 'Second', method: 'post', url: '/two', sortOrder: 2 },
  { id: 'r1', collectionId: 'root', name: 'First', method: 'GET', url: '/one', sortOrder: 1, description: 'lists things' },
  { id: 'ra', collectionId: 'a1', name: 'Deep', method: 'GET', url: '/deep' },
  { id: 'ro', collectionId: 'other', name: 'Nope', method: 'GET', url: '/x' },
];

describe('buildDocsModel', () => {
  it('flattens depth-first, folders before requests, by sortOrder', () => {
    const m = buildDocsModel(cols, reqs, 'root');
    expect(m.nodes.map((n) => n.id)).toEqual(['root', 'a', 'a1', 'ra', 'b', 'r1', 'r2']);
    expect(m.requestCount).toBe(3);
    expect(m.folderCount).toBe(3);
    expect(m.nodes.find((n) => n.id === 'r2')).toMatchObject({ method: 'POST', depth: 1 });
    expect(m.nodes.find((n) => n.id === 'ra')).toMatchObject({ depth: 3 });
  });

  it('caps depth and reports truncation', () => {
    const m = buildDocsModel(cols, reqs, 'root', 1);
    expect(m.nodes.map((n) => n.id)).toEqual(['root', 'a', 'b', 'r1', 'r2']);
    expect(m.truncated).toBe(true);
  });

  it('returns empty for an unknown root', () => {
    expect(buildDocsModel(cols, reqs, 'zzz').nodes).toEqual([]);
  });

  it('survives a parent cycle', () => {
    const cyc = [
      { id: 'x', parentId: 'y', name: 'X' },
      { id: 'y', parentId: 'x', name: 'Y' },
    ];
    expect(buildDocsModel(cyc, [], 'x').nodes.map((n) => n.id)).toEqual(['x', 'y']);
  });
});

describe('filterDocsNodes', () => {
  const nodes = buildDocsModel(cols, reqs, 'root').nodes;
  it('returns everything for an empty query', () => {
    expect(filterDocsNodes(nodes, '  ')).toBe(nodes);
  });
  it('keeps matches and their ancestor folders', () => {
    expect(filterDocsNodes(nodes, 'deep').map((n) => n.id)).toEqual(['root', 'a', 'a1', 'ra']);
  });
  it('matches url and description, all words', () => {
    expect(filterDocsNodes(nodes, '/one lists').map((n) => n.id)).toEqual(['root', 'r1']);
    expect(filterDocsNodes(nodes, '/one nothing')).toEqual([]);
  });
});

describe('folderChainIds', () => {
  it('walks to the root', () => {
    expect(folderChainIds(cols, 'a1')).toEqual(['a1', 'a', 'root']);
  });
});
