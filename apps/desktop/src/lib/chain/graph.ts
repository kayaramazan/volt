import type { ChainEdge, ChainNode } from './types';

/**
 * Execution order: topological (every node after all of its upstream nodes),
 * ties broken by board position — left to right, then top to bottom — so the
 * order matches how the board reads. Assumes the graph is acyclic (connections
 * that would close a cycle are rejected in the UI).
 */
export function executionOrder(nodes: ChainNode[], edges: ChainEdge[]): ChainNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indegree = new Map(nodes.map((n) => [n.id, 0]));
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
    out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  }
  const cmp = (a: ChainNode, b: ChainNode) => a.x - b.x || a.y - b.y;
  const ready = nodes.filter((n) => indegree.get(n.id) === 0).sort(cmp);
  const order: ChainNode[] = [];
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const t of out.get(n.id) ?? []) {
      const d = (indegree.get(t) ?? 0) - 1;
      indegree.set(t, d);
      if (d === 0) {
        ready.push(byId.get(t)!);
        ready.sort(cmp);
      }
    }
  }
  // Defensive: anything left is on a cycle — append so it's still visible.
  if (order.length < nodes.length) {
    const seen = new Set(order.map((n) => n.id));
    order.push(...nodes.filter((n) => !seen.has(n.id)).sort(cmp));
  }
  return order;
}

/** Would adding source → target create a cycle (or a duplicate / self edge)? */
export function wouldCreateCycle(edges: ChainEdge[], source: string, target: string): boolean {
  if (source === target) return true;
  if (edges.some((e) => e.source === source && e.target === target)) return true;
  // Cycle iff source is reachable from target.
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...(out.get(cur) ?? []));
  }
  return false;
}

export const NODE_WIDTH = 260;
export const NODE_HEIGHT = 128;
const COL_GAP = 90;
const ROW_GAP = 36;

/**
 * Layered left-to-right layout: column = longest path from a root, rows keep
 * the current vertical order within a column. Good enough for the small,
 * mostly linear graphs chains tend to be.
 */
export function tidyLayout(nodes: ChainNode[], edges: ChainEdge[]): ChainNode[] {
  const order = executionOrder(nodes, edges);
  const level = new Map<string, number>();
  const incoming = new Map<string, string[]>();
  for (const e of edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);
  for (const n of order) {
    const parents = incoming.get(n.id) ?? [];
    level.set(n.id, parents.length ? Math.max(...parents.map((p) => (level.get(p) ?? 0) + 1)) : 0);
  }
  const columns = new Map<number, ChainNode[]>();
  for (const n of order) {
    const l = level.get(n.id) ?? 0;
    columns.set(l, [...(columns.get(l) ?? []), n]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [l, col] of columns) {
    col.sort((a, b) => a.y - b.y);
    col.forEach((n, i) => {
      pos.set(n.id, { x: l * (NODE_WIDTH + COL_GAP), y: i * (NODE_HEIGHT + ROW_GAP) });
    });
  }
  return nodes.map((n) => ({ ...n, ...(pos.get(n.id) ?? { x: n.x, y: n.y }) }));
}
