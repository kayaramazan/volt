// F3-02: which React Flow node changes become a board edit. A drag moves the
// node in React Flow's own state only; the board (and so `chain:save`)
// changes once, when the node is dropped (`dragging: false`).

import type { ChainBoard } from './types';

export interface NodeChangeLike {
  type: string;
  id?: string;
  position?: { x: number; y: number };
  dragging?: boolean;
}

/** The board edit for a batch of node changes, or null when nothing persists (mid-drag, selection, sizing). */
export function boardEditFromNodeChanges(changes: NodeChangeLike[]): ((b: ChainBoard) => ChainBoard) | null {
  const moved = new Map<string, { x: number; y: number }>();
  const removed = new Set<string>();
  for (const c of changes) {
    if (!c.id) continue;
    if (c.type === 'position' && c.position && c.dragging !== true) moved.set(c.id, c.position);
    if (c.type === 'remove') removed.add(c.id);
  }
  if (!moved.size && !removed.size) return null;
  return (b) => ({
    ...b,
    nodes: b.nodes
      .filter((n) => !removed.has(n.id))
      .map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)),
    edges: b.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
  });
}
