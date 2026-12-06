// Pure model for the folder documentation page: flatten a folder subtree into
// an ordered node list (depth-first, sub-folders before requests, each by
// sortOrder), cap the depth, filter by a query. No React, no IO.

export interface DocsCollectionRow {
  id: string;
  parentId: string | null;
  name: string;
  description?: string | null;
  sortOrder?: number;
}

export interface DocsRequestRow {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  description?: string | null;
  sortOrder?: number;
}

export interface DocsFolderNode {
  kind: 'folder';
  id: string;
  name: string;
  description: string;
  depth: number;
  parentId: string | null;
  isRoot: boolean;
}

export interface DocsRequestNode {
  kind: 'request';
  id: string;
  name: string;
  method: string;
  url: string;
  description: string;
  depth: number;
  folderId: string;
}

export type DocsNode = DocsFolderNode | DocsRequestNode;

export interface DocsModel {
  nodes: DocsNode[];
  requestCount: number;
  folderCount: number;
  /** True when sub-folders deeper than `maxDepth` were left out. */
  truncated: boolean;
}

export const DOCS_MAX_DEPTH = 12;

function bySort<T extends { sortOrder?: number; name: string }>(a: T, b: T): number {
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);
}

/**
 * Flatten the subtree under `rootId`. The root folder is node 0 (depth 0).
 * Cycles are impossible to follow because each folder is visited once.
 */
export function buildDocsModel(
  collections: readonly DocsCollectionRow[],
  requests: readonly DocsRequestRow[],
  rootId: string,
  maxDepth = DOCS_MAX_DEPTH,
): DocsModel {
  const root = collections.find((c) => c.id === rootId);
  if (!root) return { nodes: [], requestCount: 0, folderCount: 0, truncated: false };

  const childFolders = new Map<string, DocsCollectionRow[]>();
  for (const c of collections) {
    if (!c.parentId) continue;
    const list = childFolders.get(c.parentId);
    if (list) list.push(c);
    else childFolders.set(c.parentId, [c]);
  }
  const childRequests = new Map<string, DocsRequestRow[]>();
  for (const r of requests) {
    if (!r.collectionId) continue;
    const list = childRequests.get(r.collectionId);
    if (list) list.push(r);
    else childRequests.set(r.collectionId, [r]);
  }

  const nodes: DocsNode[] = [];
  const seen = new Set<string>();
  let truncated = false;
  let requestCount = 0;
  let folderCount = 0;

  const visit = (folder: DocsCollectionRow, depth: number) => {
    seen.add(folder.id);
    nodes.push({
      kind: 'folder',
      id: folder.id,
      name: folder.name,
      description: folder.description ?? '',
      depth,
      parentId: folder.parentId,
      isRoot: depth === 0,
    });
    if (depth > 0) folderCount++;
    const subs = (childFolders.get(folder.id) ?? []).slice().sort(bySort);
    for (const sub of subs) {
      if (seen.has(sub.id)) continue;
      if (depth + 1 > maxDepth) {
        truncated = true;
        continue;
      }
      visit(sub, depth + 1);
    }
    for (const r of (childRequests.get(folder.id) ?? []).slice().sort(bySort)) {
      requestCount++;
      nodes.push({
        kind: 'request',
        id: r.id,
        name: r.name,
        method: (r.method ?? 'GET').toUpperCase(),
        url: r.url ?? '',
        description: r.description ?? '',
        depth: depth + 1,
        folderId: folder.id,
      });
    }
  };
  visit(root, 0);
  return { nodes, requestCount, folderCount, truncated };
}

/**
 * Keep nodes whose name / url / description matches every word of `query`,
 * plus the folders that contain a match (so the tree stays navigable).
 * An empty query returns the nodes untouched.
 */
export function filterDocsNodes(nodes: readonly DocsNode[], query: string): DocsNode[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return nodes as DocsNode[];
  const matches = (n: DocsNode) => {
    const hay = (
      n.kind === 'request'
        ? `${n.method} ${n.name} ${n.url} ${n.description}`
        : `${n.name} ${n.description}`
    ).toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const keep = new Set<string>();
  const parentOf = new Map<string, string | null>();
  for (const n of nodes) parentOf.set(n.id, n.kind === 'request' ? n.folderId : n.parentId);
  for (const n of nodes) {
    if (!matches(n)) continue;
    let id: string | null = n.id;
    while (id && !keep.has(id)) {
      keep.add(id);
      id = parentOf.get(id) ?? null;
    }
  }
  return nodes.filter((n) => keep.has(n.id));
}

/** Folder ids from `folderId` up to the root of the model (deepest first). */
export function folderChainIds(
  collections: readonly DocsCollectionRow[],
  folderId: string,
): string[] {
  const byId = new Map(collections.map((c) => [c.id, c]));
  const out: string[] = [];
  let cur = byId.get(folderId);
  while (cur && out.length < 100) {
    out.push(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}
