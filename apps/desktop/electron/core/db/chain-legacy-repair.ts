// F3-02: repair of pre-F3-02 boards before the hand-over validates them
// (docs/decisions/F3.md, F3-02 "As built"). The old renderer store wrote
// whatever was in memory, so a real board can fail the strict schema:
// NaN coordinates saved as null, a node or edge without an id, a node
// without `extracts`, a numeric string, a non-boolean flag. Those are
// repaired instead of dropping the whole board. What cannot be kept (a node
// without a request, an edge to a missing node, an unreadable extract or
// override row) is left out and the board is reported as repaired with loss.
//
// Only the shape is repaired here; caps are applied by the caller.

const STEP_GAP = 350; // default spacing of a node whose position was lost (graph.ts NODE_WIDTH + gap)

export interface RepairedBoard {
  board: {
    nodes: Array<Record<string, unknown>>;
    edges: Array<{ id: string; source: string; target: string }>;
    stopOnFailure: boolean;
    failOnHttpError: boolean;
    viewport?: unknown;
  };
  /** Something the user made was left out (not just defaulted or re-labelled). */
  lossy: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const newId = (prefix: string) => `${prefix}-${globalThis.crypto.randomUUID()}`;
const idOf = (v: unknown, prefix: string) => (typeof v === 'string' && v.length > 0 && v.length <= 100 ? v : newId(prefix));

function num(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1) return true;
  if (v === 'false' || v === 0) return false;
  return null;
}

/** A params / headers row; null when it has no key to keep. */
function overrideRow(v: unknown): Record<string, unknown> | null {
  if (!isObj(v) || (typeof v.key !== 'string' && typeof v.key !== 'number')) return null;
  const row: Record<string, unknown> = {
    id: idOf(v.id, 'row'),
    key: String(v.key),
    value: typeof v.value === 'string' || typeof v.value === 'number' || typeof v.value === 'boolean' ? String(v.value) : '',
  };
  const enabled = bool(v.enabled);
  if (enabled !== null) row.enabled = enabled;
  if (typeof v.description === 'string') row.description = v.description;
  if (v.kind === 'text' || v.kind === 'file') row.kind = v.kind;
  return row;
}

/**
 * Repair one legacy board. null = not a board at all (no node list), which
 * is the only case the hand-over skips.
 */
export function repairLegacyBoard(raw: unknown): RepairedBoard | null {
  if (!isObj(raw) || !Array.isArray(raw.nodes)) return null;
  let lossy = false;

  const nodes: Array<Record<string, unknown>> = [];
  const ids = new Set<string>();
  raw.nodes.forEach((n, i) => {
    if (!isObj(n) || typeof n.requestId !== 'string' || !n.requestId || n.requestId.length > 100) {
      lossy = true; // a node without a request cannot run or be shown
      return;
    }
    let id = idOf(n.id, 'node');
    if (ids.has(id)) id = newId('node');
    ids.add(id);
    const extracts: Array<Record<string, unknown>> = [];
    if (Array.isArray(n.extracts)) {
      for (const x of n.extracts) {
        if (isObj(x) && typeof x.path === 'string' && typeof x.variable === 'string') {
          extracts.push({ id: idOf(x.id, 'ex'), path: x.path.slice(0, 2000), variable: x.variable.slice(0, 500) });
        } else {
          lossy = true;
        }
      }
    } else if (n.extracts !== undefined) {
      lossy = true;
    }
    const node: Record<string, unknown> = {
      id,
      requestId: n.requestId,
      x: num(n.x) ?? i * STEP_GAP,
      y: num(n.y) ?? 0,
      extracts: extracts.slice(0, 100),
    };
    if (extracts.length > 100) lossy = true;
    if (isObj(n.overrides)) {
      const o = n.overrides;
      const overrides: Record<string, unknown> = {};
      for (const k of ['queryParams', 'headers'] as const) {
        if (o[k] === undefined) continue;
        if (!Array.isArray(o[k])) {
          lossy = true;
          continue;
        }
        const rows = (o[k] as unknown[]).map(overrideRow);
        if (rows.some((r) => r === null)) lossy = true;
        overrides[k] = rows.filter((r) => r !== null);
      }
      if (o.body !== undefined) {
        if (isObj(o.body) && typeof o.body.type === 'string') overrides.body = o.body;
        else lossy = true; // a body override without a type cannot be sent
      }
      node.overrides = overrides;
    } else if (n.overrides !== undefined && n.overrides !== null) {
      lossy = true;
    }
    nodes.push(node);
  });

  const edges: RepairedBoard['board']['edges'] = [];
  const edgeIds = new Set<string>();
  if (Array.isArray(raw.edges)) {
    for (const e of raw.edges) {
      if (!isObj(e) || typeof e.source !== 'string' || typeof e.target !== 'string' || !ids.has(e.source) || !ids.has(e.target)) {
        lossy = true; // only this edge goes: it points at a missing node
        continue;
      }
      let id = idOf(e.id, 'edge');
      if (edgeIds.has(id)) id = newId('edge');
      edgeIds.add(id);
      edges.push({ id, source: e.source, target: e.target });
    }
  } else if (raw.edges !== undefined) {
    lossy = true;
  }

  return {
    board: {
      nodes,
      edges,
      stopOnFailure: bool(raw.stopOnFailure) ?? true,
      failOnHttpError: bool(raw.failOnHttpError) ?? true,
      ...(raw.viewport !== undefined && { viewport: raw.viewport }),
    },
    lossy,
  };
}

/** Legacy chain name: a string as is, a number as text, anything else a default (reported as loss). */
export function legacyName(v: unknown): { name: unknown; lossy: boolean } {
  if (typeof v === 'string') return { name: v, lossy: false };
  if (typeof v === 'number' && Number.isFinite(v)) return { name: String(v), lossy: false };
  return { name: '', lossy: v !== undefined && v !== null };
}
