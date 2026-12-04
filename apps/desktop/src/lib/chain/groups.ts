// Pure helpers behind the sidebar Chains pane: grouping by one-level folder,
// sorting, filtering, group moves, and the per-workspace collapse state.

import type { ChainSummary } from '@volt/shared';

/** Longest group name (mirrors CHAIN_FOLDER_MAX in @volt/shared). */
export const FOLDER_MAX = 100;
/** Above this many rows the pane shows PAGE_SIZE at a time plus "Show more". */
export const PAGE_THRESHOLD = 100;
export const PAGE_SIZE = 50;

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

export interface ChainGroup {
  /** Group name; null = the ungrouped chains. */
  name: string | null;
  chains: ChainSummary[];
}

export interface GroupedChains {
  /** Named groups, sorted by name. */
  groups: ChainGroup[];
  /** Chains without a group, sorted by name. */
  ungrouped: ChainSummary[];
  /** Number of chains that passed the filter. */
  count: number;
}

/** Trimmed group name, or null when empty/too long (not a valid folder). */
export function normalizeFolder(raw: string | null | undefined): string | null {
  const t = raw?.trim();
  if (!t || t.length > FOLDER_MAX) return null;
  return t;
}

const folderOf = (c: ChainSummary) => normalizeFolder(c.folder);

/** Existing group names, sorted. */
export function folderNames(chains: ChainSummary[]): string[] {
  const set = new Set<string>();
  for (const c of chains) {
    const f = folderOf(c);
    if (f) set.add(f);
  }
  return [...set].sort((a, b) => byName({ name: a }, { name: b }));
}

/**
 * Group, sort and filter in one pass. The query matches a chain's name or its
 * group name (a matching group name keeps all its chains).
 */
export function groupChains(chains: ChainSummary[], query = ''): GroupedChains {
  const q = query.trim().toLowerCase();
  const map = new Map<string, ChainSummary[]>();
  const ungrouped: ChainSummary[] = [];
  let count = 0;
  for (const c of chains) {
    const f = folderOf(c);
    if (q && !c.name.toLowerCase().includes(q) && !(f && f.toLowerCase().includes(q))) continue;
    count++;
    if (!f) {
      ungrouped.push(c);
      continue;
    }
    const list = map.get(f);
    if (list) list.push(c);
    else map.set(f, [c]);
  }
  const groups = [...map.entries()]
    .map(([name, list]) => ({ name, chains: list.sort(byName) }))
    .sort(byName);
  return { groups, ungrouped: ungrouped.sort(byName), count };
}

/** Ids of the chains whose folder is `from` (the chains a group rename / ungroup touches). */
export function chainIdsInFolder(chains: ChainSummary[], from: string): string[] {
  return chains.filter((c) => folderOf(c) === from).map((c) => c.id);
}

/** Flat row list for paging: group headers are not counted, chains are. */
export function pageGroups(g: GroupedChains, limit: number): GroupedChains {
  let left = limit;
  const take = (list: ChainSummary[]) => {
    const part = list.slice(0, Math.max(0, left));
    left -= part.length;
    return part;
  };
  const groups: ChainGroup[] = [];
  for (const grp of g.groups) {
    const chains = take(grp.chains);
    if (chains.length) groups.push({ name: grp.name, chains });
  }
  return { groups, ungrouped: take(g.ungrouped), count: g.count };
}

// ─── Collapse state (device-local, per workspace) ──────────────────────────

export const COLLAPSED_KEY = (workspaceId: string) => `volt:chain-groups-collapsed:${workspaceId}`;

export function readCollapsed(workspaceId: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY(workspaceId)) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Writes only names that still exist, so the stored list stays bounded. */
export function writeCollapsed(workspaceId: string, collapsed: Set<string>, existing: string[]): void {
  try {
    const keep = existing.filter((n) => collapsed.has(n));
    if (keep.length) localStorage.setItem(COLLAPSED_KEY(workspaceId), JSON.stringify(keep));
    else localStorage.removeItem(COLLAPSED_KEY(workspaceId));
  } catch {
    /* storage unavailable: groups open next time */
  }
}
