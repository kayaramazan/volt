// F3-02: the renderer chain store is a cache of main's boards: summaries plus
// an LRU of at most 8 open boards, saves on one 500 ms one-shot debounce.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  type Row = { id: string; workspaceId: string; name: string; board: unknown; viewport: unknown; createdAt: number; updatedAt: number };
  const rows = new Map<string, Row>();
  const calls: Array<{ channel: string; input: Record<string, unknown> }> = [];
  let clock = 1_000;
  const api: Record<string, (input: Record<string, unknown>) => Promise<unknown>> = {
    'chain:list': async (i) =>
      [...rows.values()]
        .filter((r) => r.workspaceId === i.workspaceId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((r) => ({
          id: r.id,
          workspaceId: r.workspaceId,
          name: r.name,
          updatedAt: r.updatedAt,
          nodeCount: (r.board as { nodes: unknown[] }).nodes.length,
          edgeCount: (r.board as { edges: unknown[] }).edges.length,
        })),
    'chain:get': async (i) => {
      const r = rows.get(String(i.id));
      return r ? structuredClone(r) : null;
    },
    'chain:create': async (i) => {
      const id = (i.id as string | undefined) ?? `00000000-0000-4000-8000-${String(rows.size + 1).padStart(12, '0')}`;
      const r = { id, workspaceId: String(i.workspaceId), name: String(i.name), board: i.board, viewport: null, createdAt: ++clock, updatedAt: clock };
      rows.set(id, r);
      const b = r.board as { nodes: unknown[]; edges: unknown[] };
      return { id, workspaceId: r.workspaceId, name: r.name, updatedAt: r.updatedAt, createdAt: r.createdAt, nodeCount: b.nodes.length, edgeCount: b.edges.length };
    },
    'chain:save': async (i) => {
      const r = rows.get(String(i.id))!;
      if (state.staleNext) {
        state.staleNext = false;
        throw new Error("Error invoking remote method 'chain:save': Error: CHAIN_STALE: A teammate changed this chain.");
      }
      if (i.board !== undefined) r.board = structuredClone(i.board);
      if (i.name !== undefined) r.name = String(i.name);
      r.updatedAt = ++clock;
      return { updatedAt: r.updatedAt, changed: true };
    },
    'chain:setViewport': async (i) => {
      rows.get(String(i.id))!.viewport = i.viewport;
      return { ok: true };
    },
    'chain:setFolder': async () => {
      if (state.failFolder) throw new Error("Error invoking remote method 'chain:setFolder': Error: boom");
      return { updatedAt: ++clock, changed: true };
    },
    'chain:delete': async (i) => {
      rows.delete(String(i.id));
      return { ok: true };
    },
  };
  const state = { staleNext: false, failFolder: false };
  const voltApi = new Proxy(
    {},
    {
      get: (_t, channel: string) => (input: Record<string, unknown>) => {
        calls.push({ channel, input });
        return api[channel]!(input);
      },
    },
  );
  return { rows, calls, voltApi, state, api };
});

vi.mock('@/lib/volt-api', () => ({ voltApi: h.voltApi, onVoltEvent: () => () => {} }));
vi.mock('@/lib/chain/legacy-import', () => ({ whenLegacyImportSettled: async () => {} }));
vi.mock('@/stores/toasts', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

import { boardEditFromNodeChanges } from '@/lib/chain/board-changes';
// Static: a cold dynamic import of mcp-ops inside a test took ~0.5 s and
// timed out under a loaded full run.
import { runChainOp } from '@/lib/chain/mcp-ops';
import { emptyBoard, type ChainBoard } from '@/lib/chain/types';

import {
  MAX_OPEN_BOARDS,
  SAVE_DEBOUNCE_MS,
  __resetChainStoreForTests,
  flushChainSaves,
  hasPendingSave,
  reportChainError,
  useChain,
} from './chain';
import { toast } from '@/stores/toasts';

const WS = 'ws-1';
const store = () => useChain.getState();
const saves = () => h.calls.filter((c) => c.channel === 'chain:save');
const boardWith = (n: number): ChainBoard => ({
  ...emptyBoard(),
  nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, requestId: `r${i}`, x: i * 100, y: 0, extracts: [] })),
});

async function seed(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(await store().createChain(WS, `C${i}`, boardWith(1)));
  // Start from an empty cache, as after an app start.
  __resetChainStoreForTests();
  h.calls.length = 0;
  await store().loadList(WS);
  return ids;
}

beforeEach(() => {
  h.rows.clear();
  h.calls.length = 0;
  h.state.staleNext = false;
  h.state.failFolder = false;
  __resetChainStoreForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('LRU of open boards', () => {
  it('keeps at most 8 boards; the least recently used goes, silently', async () => {
    const ids = await seed(10);
    for (const id of ids.slice(0, 9)) await store().openChain(id);
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
    expect(store().chains[ids[0]!]).toBeUndefined();
    // Reopening loads it again from main (with its viewport).
    h.rows.get(ids[0]!)!.viewport = { x: 1, y: 2, zoom: 1 };
    expect((await store().openChain(ids[0]!))?.viewport).toEqual({ x: 1, y: 2, zoom: 1 });
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
    // The summaries never hold boards.
    expect(store().lists[WS]).toHaveLength(10);
    expect(JSON.stringify(store().lists[WS])).not.toContain('nodes');
  });

  it('never evicts a running board or one with a pending save', async () => {
    vi.useFakeTimers();
    const ids = await seed(10);
    await store().openChain(ids[0]!);
    await store().openChain(ids[1]!);
    store().setRunning(ids[0]!, true);
    store().updateBoard(ids[1]!, (b) => ({ ...b, stopOnFailure: !b.stopOnFailure })); // pending save
    for (const id of ids.slice(2, 10)) await store().openChain(id);

    const cached = Object.keys(store().chains);
    expect(cached).toHaveLength(MAX_OPEN_BOARDS);
    expect(cached).toContain(ids[0]);
    expect(cached).toContain(ids[1]);
    expect(cached).not.toContain(ids[2]); // the next-oldest went instead

    // Once saved and stopped they are ordinary LRU entries again.
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    store().setRunning(ids[0]!, false);
    await store().openChain(ids[2]!);
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
    expect(store().chains[ids[0]!]).toBeUndefined();
  });
});

describe('saving', () => {
  it('a drag produces zero chain:save until the drop, then exactly one after the debounce', async () => {
    vi.useFakeTimers();
    const [id] = await seed(1);
    await store().openChain(id!);
    // 2 s of drag moves (React Flow reports dragging: true on every frame).
    for (let t = 0; t < 120; t++) {
      const edit = boardEditFromNodeChanges([{ type: 'position', id: 'n0', position: { x: t, y: t }, dragging: true }]);
      if (edit) store().updateBoard(id!, edit);
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(saves()).toHaveLength(0);
    expect(store().chains[id!]!.board.nodes[0]).toMatchObject({ x: 0, y: 0 }); // board untouched mid-drag

    const drop = boardEditFromNodeChanges([{ type: 'position', id: 'n0', position: { x: 400, y: 80 }, dragging: false }]);
    store().updateBoard(id!, drop!);
    expect(saves()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(saves()).toHaveLength(1);
    expect((saves()[0]!.input.board as ChainBoard).nodes[0]).toMatchObject({ x: 400, y: 80 });
    expect(h.rows.get(id!)!.board).toMatchObject({ nodes: [{ x: 400, y: 80 }] });
  });

  it('edits within the debounce coalesce into one save; flush sends at once; pan/zoom never saves the board', async () => {
    vi.useFakeTimers();
    const [id] = await seed(1);
    await store().openChain(id!);
    store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
    store().renameChain(id!, 'Renamed');
    store().setViewport(id!, { x: 5, y: 6, zoom: 1.2 });
    await flushChainSaves();
    expect(saves()).toHaveLength(1);
    expect(saves()[0]!.input).toMatchObject({ id, name: 'Renamed', board: { stopOnFailure: false } });
    expect(h.calls.filter((c) => c.channel === 'chain:setViewport')).toHaveLength(1);

    h.calls.length = 0;
    store().setViewport(id!, { x: 50, y: 60, zoom: 0.5 });
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(saves()).toHaveLength(0);
    expect(h.calls.map((c) => c.channel)).toEqual(['chain:setViewport']);
    // Base moves with our own saves, so the next save is not stale.
    expect(store().chains[id!]!.baseUpdatedAt).toBe(h.rows.get(id!)!.updatedAt);
  });

  it('CHAIN_STALE reloads the board from main and shows the "last edit was not saved" strip', async () => {
    const [id] = await seed(1);
    store().setActiveChain(WS, id!);
    await store().openChain(id!);
    h.rows.get(id!)!.board = boardWith(3); // a pull changed it in main
    h.state.staleNext = true;
    store().updateBoard(id!, (b) => ({ ...b, nodes: [] }));
    await flushChainSaves();
    expect(store().chains[id!]!.board.nodes).toHaveLength(3);
    expect(store().notice).toEqual({ chainId: id, kind: 'stale' });
    // Switching boards clears it.
    store().setActiveChain(WS, 'other');
    expect(store().notice).toBeNull();
  });

  it('a pull overwrite of an open board reloads it and shows the Conflicts strip; vanished nodes drop their results', async () => {
    const [id] = await seed(1);
    store().setActiveChain(WS, id!);
    await store().openChain(id!);
    store().setNodeRun(id!, 'n0', { status: 'success' } as never);
    h.rows.get(id!)!.board = { ...emptyBoard(), nodes: [] };
    await store().onConflict(id!);
    expect(store().chains[id!]!.board.nodes).toEqual([]);
    expect(store().runs[id!]).toEqual({});
    expect(store().notice).toEqual({ chainId: id, kind: 'conflict' });
  });
});

describe('empty workspace: placeholder board', () => {
  const writes = () => h.calls.filter((c) => c.channel !== 'chain:list' && c.channel !== 'chain:get');

  it('opening the panel, panning and zooming write nothing; repeated effects share one placeholder', async () => {
    vi.useFakeTimers();
    const [a, b] = await Promise.all([store().ensureActiveChain(WS), store().ensureActiveChain(WS)]);
    expect(a).toBe(b);
    expect(store().chains[a!]).toMatchObject({ placeholder: true, name: 'Chain 1' });
    expect(store().lists[WS]!.map((c) => c.id)).toEqual([a]);
    store().setViewport(a!, { x: 3, y: 4, zoom: 1.5 });
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 4);
    await flushChainSaves();
    // Closing and reopening the panel: the list refresh keeps the same placeholder.
    await store().refreshList(WS);
    expect(await store().ensureActiveChain(WS)).toBe(a);
    expect(writes()).toEqual([]);
    expect(h.rows.size).toBe(0);
  });

  it('the first real edit creates it in main exactly once (same id); later edits are ordinary saves', async () => {
    vi.useFakeTimers();
    const id = (await store().ensureActiveChain(WS))!;
    store().setViewport(id, { x: 1, y: 1, zoom: 1 });
    store().updateBoard(id, (b) => ({ ...b, nodes: boardWith(2).nodes, edges: [{ id: 'e', source: 'n0', target: 'n1' }] }));
    store().renameChain(id, 'Login');
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create').map((c) => c.input)).toEqual([
      expect.objectContaining({ id, workspaceId: WS, name: 'Login' }),
    ]);
    expect(saves()).toHaveLength(0);
    expect(store().chains[id]!.placeholder).toBe(false);
    expect(store().lists[WS]).toEqual([expect.objectContaining({ id, nodeCount: 2, edgeCount: 1 })]);
    // The pan/zoom done before the edit is kept once the row exists.
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.rows.get(id)!.viewport).toEqual({ x: 1, y: 1, zoom: 1 });

    store().updateBoard(id, (b) => ({ ...b, stopOnFailure: false }));
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(saves()).toHaveLength(1);
  });

  it('a teammate board arriving replaces an untouched placeholder; deleting a placeholder makes no IPC; viewers get none', async () => {
    const id = (await store().ensureActiveChain(WS))!;
    await store().deleteChain(id);
    expect(writes()).toEqual([]);

    const ph = (await store().ensureActiveChain(WS))!;
    h.rows.set('t1', { id: 't1', workspaceId: WS, name: 'Theirs', board: boardWith(1), viewport: null, createdAt: 1, updatedAt: 5 });
    await store().refreshList(WS);
    expect(store().chains[ph]).toBeUndefined();
    expect(await store().ensureActiveChain(WS)).toBe('t1');
    expect(writes()).toEqual([]);

    expect(await store().ensureActiveChain('viewer-ws', false)).toBeNull();
    expect(store().lists['viewer-ws']).toEqual([]);
  });
});

describe('MCP list_chains', () => {
  it('returns stepCount and connectionCount from the summaries, without loading boards', async () => {
    await store().createChain(WS, 'Two steps', {
      ...boardWith(2),
      edges: [{ id: 'e', source: 'n0', target: 'n1' }],
    });
    __resetChainStoreForTests();
    h.calls.length = 0;
    const out = (await runChainOp('list', { workspaceId: WS }, {} as never)) as {
      chains: Array<Record<string, unknown>>;
    };
    expect(out.chains).toEqual([
      expect.objectContaining({ name: 'Two steps', stepCount: 2, connectionCount: 1 }),
    ]);
    expect(h.calls.map((c) => c.channel)).toEqual(['chain:list']);
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-02)
// ─────────────────────────────────────────────────────────

describe('F3 functional: LRU details', () => {
  it('the placeholder is never evicted, however many boards are opened; the cache (placeholder included) never exceeds 8', async () => {
    const ids = await seed(12);
    const ph = (await store().ensureActiveChain('empty-ws'))!;
    for (const id of ids) await store().openChain(id);
    expect(store().chains[ph]).toMatchObject({ placeholder: true });
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
    expect(h.rows.size).toBe(12); // nothing was lost or created by eviction
  });

  it('an edited board is never evicted before its save has landed; after that the edit is in main (nothing lost)', async () => {
    vi.useFakeTimers();
    const ids = await seed(12);
    await store().openChain(ids[0]!);
    store().updateBoard(ids[0]!, (b) => ({ ...b, stopOnFailure: false }));
    for (const id of ids.slice(1)) await store().openChain(id); // 11 more opens while the save is pending
    expect(store().chains[ids[0]!]).toBeDefined();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect((h.rows.get(ids[0]!)!.board as ChainBoard).stopOnFailure).toBe(false);
    await store().openChain(ids[1]!);
    await store().openChain(ids[2]!);
    expect(Object.keys(store().chains).length).toBeLessThanOrEqual(MAX_OPEN_BOARDS);
    // Reopening an evicted board returns the saved edit.
    expect((await store().openChain(ids[0]!))!.board.stopOnFailure).toBe(false);
  });

  it('with 8 pinned boards (running) the 9th board that is opened stays (cache goes over 8) and the cache shrinks back once the runs end', async () => {
    const ids = await seed(10);
    for (const id of ids.slice(0, MAX_OPEN_BOARDS)) {
      await store().openChain(id);
      store().setRunning(id, true);
    }
    const opened = await store().openChain(ids[8]!);
    expect(opened).not.toBeNull();
    expect(store().chains[ids[8]!]).toBeDefined();
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS + 1);
    for (const id of ids.slice(0, MAX_OPEN_BOARDS)) store().setRunning(id, false);
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
    expect(store().chains[ids[8]!]).toBeDefined(); // the most recent board is never the one trimmed
  });

  it('the active board stays cached while other boards are opened (e.g. by MCP tools)', async () => {
    const ids = await seed(12);
    store().setActiveChain(WS, ids[0]!);
    await store().openChain(ids[0]!);
    for (const id of ids.slice(1)) await store().openChain(id);
    expect(store().chains[ids[0]!]).toBeDefined();
    expect(Object.keys(store().chains)).toHaveLength(MAX_OPEN_BOARDS);
  });

  it('8 untouched placeholders (empty workspaces visited) do not stop a real board from opening', async () => {
    for (let i = 0; i < MAX_OPEN_BOARDS; i++) await store().ensureActiveChain(`empty-${i}`);
    const [id] = await (async () => {
      const row = { id: '00000000-0000-4000-8000-0000000000aa', workspaceId: 'ws-real', name: 'Real', board: boardWith(1), viewport: null, createdAt: 1, updatedAt: 1 };
      h.rows.set(row.id, row);
      return [row.id];
    })();
    await store().openChain(id!);
    expect(store().chains[id!]).toBeDefined();
  });
});

describe('F3 functional: flush paths', () => {
  it('flushChainSaves sends a pending save at once (unmount / workspace switch path) and clears the timer', async () => {
    vi.useFakeTimers();
    const [id] = await seed(1);
    await store().openChain(id!);
    store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
    expect(saves()).toHaveLength(0);
    await flushChainSaves();
    expect(saves()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 3);
    expect(saves()).toHaveLength(1); // the timer did not fire a second save
  });

  it('a pending save for a placeholder is flushed as a create (not a save) on unmount', async () => {
    vi.useFakeTimers();
    const id = (await store().ensureActiveChain(WS))!;
    store().updateBoard(id, (b) => ({ ...b, nodes: boardWith(1).nodes }));
    await flushChainSaves();
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(saves()).toHaveLength(0);
    expect(h.rows.get(id)).toBeDefined();
  });

  it('a no-op edit (same board identity) schedules nothing; viewport equal to the current one schedules nothing', async () => {
    vi.useFakeTimers();
    const [id] = await seed(1);
    await store().openChain(id!);
    store().updateBoard(id!, (b) => b);
    store().setViewport(id!, { x: 1, y: 1, zoom: 1 });
    await flushChainSaves();
    h.calls.length = 0;
    store().setViewport(id!, { x: 1, y: 1, zoom: 1 });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2);
    expect(h.calls).toEqual([]);
  });
});

describe('F3 functional: stale-save guard as seen from the renderer (guard semantics of main)', () => {
  /** main's guard: reject when updated_at moved and the row is clean; writes mark the row dirty. */
  function installGuard() {
    const dirty = new Map<string, boolean>();
    const orig = h.api['chain:save']!;
    h.api['chain:save'] = async (i) => {
      const r = h.rows.get(String(i.id))!;
      const isDirty = dirty.get(r.id) ?? false;
      if (r.updatedAt !== i.baseUpdatedAt && !isDirty) {
        throw new Error("Error invoking remote method 'chain:save': Error: CHAIN_STALE: A teammate changed this chain.");
      }
      const out = await orig(i);
      dirty.set(r.id, true);
      return out;
    };
    return { ack: (id: string) => dirty.set(id, false), restore: () => (h.api['chain:save'] = orig) };
  }

  it('sequential edits with a push ack between every save never hit CHAIN_STALE and never show the strip', async () => {
    vi.useFakeTimers();
    const g = installGuard();
    try {
      const [id] = await seed(1);
      store().setActiveChain(WS, id!);
      await store().openChain(id!);
      for (let i = 0; i < 5; i++) {
        store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: i % 2 === 0 }));
        await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
        g.ack(id!); // our own push ack lands between two edits
      }
      expect(saves()).toHaveLength(5);
      expect(store().notice).toBeNull();
    } finally {
      g.restore();
    }
  });

  it('a teammate pull between two edits makes the second one CHAIN_STALE: board reloads, strip shows (no silent overwrite)', async () => {
    vi.useFakeTimers();
    const g = installGuard();
    try {
      const [id] = await seed(1);
      store().setActiveChain(WS, id!);
      await store().openChain(id!);
      store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      g.ack(id!);
      // A pull rewrote the row in main (updated_at moved, clean).
      h.rows.get(id!)!.board = boardWith(4);
      h.rows.get(id!)!.updatedAt += 10;
      store().updateBoard(id!, (b) => ({ ...b, nodes: [] }));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      expect(store().notice).toEqual({ chainId: id, kind: 'stale' });
      expect(store().chains[id!]!.board.nodes).toHaveLength(4);
      expect((h.rows.get(id!)!.board as ChainBoard).nodes).toHaveLength(4); // the teammate's version survived
    } finally {
      g.restore();
    }
  });

  it('two saves of one board (flush right after a debounce flush) with an ack in between: serialized, no false CHAIN_STALE', async () => {
    const g = installGuard();
    const orig = h.api['chain:save']!;
    let first = true;
    h.api['chain:save'] = async (i) => {
      const out = await orig(i);
      if (first) {
        first = false;
        g.ack(String(i.id)); // the push of save #1 is acked before save #2 reaches main
      }
      return out;
    };
    try {
      const [id] = await seed(1);
      store().setActiveChain(WS, id!);
      await store().openChain(id!);
      store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
      const p1 = flushChainSaves(); // debounce fired: save #1 on its way (base = U0)
      store().updateBoard(id!, (b) => ({ ...b, failOnHttpError: false }));
      const p2 = flushChainSaves(); // unmount / beforeunload flush: save #2 also based on U0
      await Promise.all([p1, p2]);
      expect(store().notice).toBeNull();
      expect((h.rows.get(id!)!.board as ChainBoard).failOnHttpError).toBe(false);
    } finally {
      g.restore();
      h.api['chain:save'] = orig;
    }
  });
});

describe('F3 functional: placeholder rule, extra cases', () => {
  const writes = () => h.calls.filter((c) => c.channel !== 'chain:list' && c.channel !== 'chain:get');

  it('two editors on the same empty workspace create nothing until someone edits; each has an independent placeholder id', async () => {
    const a = (await store().ensureActiveChain(WS))!;
    __resetChainStoreForTests(); // "the other device"
    const b = (await store().ensureActiveChain(WS))!;
    expect(a).not.toBe(b);
    expect(writes()).toEqual([]);
    expect(h.rows.size).toBe(0);
  });

  it('panel open/close/open and workspace switching in an empty workspace: still zero writes and one placeholder per workspace', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < 3; i++) {
      await store().ensureActiveChain(WS);
      await store().refreshList(WS);
      await flushChainSaves();
    }
    const other = (await store().ensureActiveChain('ws-2'))!;
    await flushChainSaves();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 3);
    expect(Object.values(store().chains).filter((c) => c.placeholder)).toHaveLength(2);
    expect(store().chains[other]!.workspaceId).toBe('ws-2');
    expect(writes()).toEqual([]);
  });

  it('a rename-only first edit creates the board once, with the new name and the same id', async () => {
    vi.useFakeTimers();
    const id = (await store().ensureActiveChain(WS))!;
    store().renameChain(id, 'Named first');
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create').map((c) => c.input)).toEqual([expect.objectContaining({ id, name: 'Named first' })]);
    expect(h.rows.get(id)!.name).toBe('Named first');
  });

  it('a placeholder edited while its teammate-board list arrives is NOT dropped (pending edit wins), and still persists once', async () => {
    vi.useFakeTimers();
    const ph = (await store().ensureActiveChain(WS))!;
    store().updateBoard(ph, (b) => ({ ...b, nodes: boardWith(1).nodes })); // edit pending
    h.rows.set('t1', { id: 't1', workspaceId: WS, name: 'Theirs', board: boardWith(1), viewport: null, createdAt: 1, updatedAt: 5 });
    await store().refreshList(WS);
    expect(store().chains[ph]).toBeDefined();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(h.rows.has(ph)).toBe(true);
  });

  it('create failing with CHAIN_BOARD_TOO_LARGE keeps the placeholder in memory (edit stays on screen) and flags tooLarge', async () => {
    vi.useFakeTimers();
    const orig = h.api['chain:create']!;
    h.api['chain:create'] = async () => {
      throw new Error('CHAIN_BOARD_TOO_LARGE: This chain is too large to sync (max 300 nodes).');
    };
    try {
      const id = (await store().ensureActiveChain(WS))!;
      store().updateBoard(id, (b) => ({ ...b, nodes: boardWith(2).nodes }));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      expect(store().tooLarge[id]).toBe(true);
      expect(store().chains[id]).toMatchObject({ placeholder: true });
      expect(store().chains[id]!.board.nodes).toHaveLength(2);
    } finally {
      h.api['chain:create'] = orig;
    }
  });

  it('count cap in the renderer: createChain with 200 boards listed throws before any IPC create', async () => {
    h.rows.clear();
    for (let i = 0; i < 200; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      h.rows.set(id, { id, workspaceId: WS, name: `C${i}`, board: boardWith(0), viewport: null, createdAt: 1, updatedAt: 1 });
    }
    await store().loadList(WS);
    h.calls.length = 0;
    await expect(store().createChain(WS, 'one too many')).rejects.toThrow(/maximum of 200 chains/);
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toEqual([]);
  });
});

describe('F3 functional: MCP ops through the store', () => {
  const viewerQc = { getQueryData: () => ({ team: [{ id: WS, role: 'VIEWER' }], personal: [] }) } as never;
  const editorQc = { getQueryData: () => ({ team: [{ id: WS, role: 'EDITOR' }], personal: [] }) } as never;

  it('every editing op is refused for a viewer before any write; list/get/open/run stay allowed', async () => {
    h.rows.set('c1', { id: 'c1', workspaceId: WS, name: 'Team', board: boardWith(2), viewport: null, createdAt: 1, updatedAt: 5 });
    h.calls.length = 0;
    const ops: Array<[string, Record<string, unknown>]> = [
      ['create', { workspaceId: WS, name: 'x', steps: [] }],
      ['update', { chainId: 'c1', name: 'renamed' }],
      ['delete', { chainId: 'c1' }],
      ['duplicate', { chainId: 'c1' }],
      ['addStep', { chainId: 'c1', requestId: 'r' }],
      ['updateStep', { chainId: 'c1', stepId: 'n0' }],
      ['removeStep', { chainId: 'c1', stepId: 'n0' }],
      ['connect', { chainId: 'c1', from: 'n0', to: 'n1' }],
      ['disconnect', { chainId: 'c1', from: 'n0', to: 'n1' }],
    ];
    for (const [op, args] of ops) {
      await expect(runChainOp(op, args, viewerQc), op).rejects.toThrow(/View-only workspace/);
    }
    await vi.advanceTimersByTimeAsync?.(0).catch?.(() => undefined);
    await flushChainSaves();
    expect(h.calls.filter((c) => ['chain:save', 'chain:create', 'chain:delete'].includes(c.channel))).toEqual([]);
    // Reads keep working for a viewer.
    expect((await runChainOp('list', { workspaceId: WS }, viewerQc) as { chains: unknown[] }).chains).toHaveLength(1);
    expect((await runChainOp('get', { chainId: 'c1' }, viewerQc) as { steps: unknown[] }).steps).toHaveLength(2);
    expect(h.rows.get('c1')).toMatchObject({ name: 'Team', updatedAt: 5 });
  });

  it('MCP edit of the placeholder persists it exactly once; further MCP edits are ordinary saves', async () => {
    vi.useFakeTimers();
    const ph = (await store().ensureActiveChain(WS))!;
    h.calls.length = 0;
    await runChainOp('addStep', { chainId: ph, requestId: 'r1' }, editorQc);
    await runChainOp('addStep', { chainId: ph, requestId: 'r2' }, editorQc);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(saves()).toHaveLength(0);
    expect((h.rows.get(ph)!.board as ChainBoard).nodes).toHaveLength(2);
    await runChainOp('addStep', { chainId: ph, requestId: 'r3' }, editorQc);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(saves()).toHaveLength(1);
    expect((h.rows.get(ph)!.board as ChainBoard).nodes).toHaveLength(3);
  });

  it('MCP create writes one chain:create with the full board (no create + save pair)', async () => {
    h.calls.length = 0;
    const out = (await runChainOp('create', { workspaceId: WS, name: 'Flow', steps: [{ requestId: 'a' }, { requestId: 'b' }] }, editorQc)) as { id: string; steps: unknown[] };
    await flushChainSaves();
    expect(h.calls.filter((c) => c.channel === 'chain:create')).toHaveLength(1);
    expect(saves()).toHaveLength(0);
    expect(out.steps).toHaveLength(2);
    expect((h.rows.get(out.id)!.board as ChainBoard).edges).toHaveLength(1);
  });

  it('MCP list_chains on an unloaded workspace loads summaries only (one chain:list, no chain:get)', async () => {
    h.rows.set('c9', { id: 'c9', workspaceId: WS, name: 'Nine', board: { ...boardWith(3), edges: [{ id: 'e', source: 'n0', target: 'n1' }] }, viewport: null, createdAt: 1, updatedAt: 9 });
    h.calls.length = 0;
    const out = (await runChainOp('list', { workspaceId: WS }, editorQc)) as { chains: Array<{ stepCount: number; connectionCount: number }> };
    expect(out.chains[0]).toMatchObject({ stepCount: 3, connectionCount: 1 });
    expect(h.calls.map((c) => c.channel)).toEqual(['chain:list']);
  });
});

describe('F3 functional round 2: cache bound, queue semantics', () => {
  /** main's guard (see the earlier describe): reject when updated_at moved and the row is clean. */
  function guard() {
    const dirty = new Map<string, boolean>();
    const orig = h.api['chain:save']!;
    h.api['chain:save'] = async (i) => {
      const r = h.rows.get(String(i.id))!;
      if (r.updatedAt !== i.baseUpdatedAt && !(dirty.get(r.id) ?? false)) {
        throw new Error("Error invoking remote method 'chain:save': Error: CHAIN_STALE: A teammate changed this chain.");
      }
      const out = await orig(i);
      dirty.set(r.id, true);
      return out;
    };
    return { ack: (id: string) => dirty.set(id, false), restore: () => (h.api['chain:save'] = orig) };
  }

  it('open 50 boards with a pending save each: nothing is evicted while unsaved (cache goes over 8), then every save lands, nothing is lost and the cache is back to at most 8', async () => {
    vi.useFakeTimers();
    const ids = await seed(50);
    for (const [i, id] of ids.entries()) {
      await store().openChain(id);
      store().updateBoard(id, (b) => ({ ...b, nodes: [...b.nodes, { id: `x${i}`, requestId: 'r', x: i, y: 0, extracts: [] }] }));
      // The board being opened is always cached, even when every other one is pinned.
      expect(store().chains[id]).toBeDefined();
    }
    expect(Object.keys(store().chains)).toHaveLength(50); // all pinned by their unsaved edit
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(0);
    expect(saves()).toHaveLength(50);
    expect(Object.keys(store().chains).length).toBeLessThanOrEqual(MAX_OPEN_BOARDS);
    for (const [i, id] of ids.entries()) {
      expect((h.rows.get(id)!.board as ChainBoard).nodes.map((n) => n.id)).toContain(`x${i}`);
    }
    // The most recently opened board is still there; summaries of evicted boards are gone from the cache maps.
    expect(store().chains[ids[49]!]).toBeDefined();
    expect(Object.keys(store().summaries).length).toBeLessThanOrEqual(MAX_OPEN_BOARDS);
    // Opening and dropping 50 more never grows it past 8 once nothing is pinned.
    for (const id of ids) await store().openChain(id);
    expect(Object.keys(store().chains).length).toBeLessThanOrEqual(MAX_OPEN_BOARDS);
  });

  it('40 quick edits with acks interleaved at odd moments: no CHAIN_STALE, no strip, the last edit is the one in main', async () => {
    vi.useFakeTimers();
    const g = guard();
    try {
      const [id] = await seed(1);
      store().setActiveChain(WS, id!);
      await store().openChain(id!);
      for (let i = 0; i < 40; i++) {
        store().updateBoard(id!, (b) => ({ ...b, nodes: [{ id: `n${i}`, requestId: 'r', x: i, y: 0, extracts: [] }] }));
        await vi.advanceTimersByTimeAsync(i % 3 === 0 ? SAVE_DEBOUNCE_MS + 1 : 120);
        if (i % 2 === 1) g.ack(id!);
        if (i % 5 === 0) {
          // an explicit flush on top of the timer (unmount-style) while a save may be in flight
          void flushChainSaves();
        }
      }
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2);
      g.ack(id!);
      expect(store().notice).toBeNull();
      expect((h.rows.get(id!)!.board as ChainBoard).nodes.map((n) => n.id)).toEqual(['n39']);
      expect(hasPendingSave(id!)).toBe(false);
    } finally {
      g.restore();
    }
  });

  it('a teammate change that lands between two queued saves is detected: the second save is CHAIN_STALE, the board reloads, the teammate version survives', async () => {
    const g = guard();
    const orig = h.api['chain:save']!;
    let n = 0;
    h.api['chain:save'] = async (i) => {
      const out = await orig(i);
      if (++n === 1) {
        g.ack(String(i.id)); // our push of save #1 is acked...
        const r = h.rows.get(String(i.id))!; // ...and a pull then rewrites the row (updated_at moves, clean)
        r.board = boardWith(5);
        r.updatedAt += 10;
      }
      return out;
    };
    try {
      const [id] = await seed(1);
      store().setActiveChain(WS, id!);
      await store().openChain(id!);
      store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
      const p1 = flushChainSaves();
      store().updateBoard(id!, (b) => ({ ...b, nodes: [] }));
      const p2 = flushChainSaves(); // queued behind #1
      await Promise.all([p1, p2]);
      expect(store().notice).toEqual({ chainId: id, kind: 'stale' });
      expect(store().chains[id!]!.board.nodes).toHaveLength(5);
      expect((h.rows.get(id!)!.board as ChainBoard).nodes).toHaveLength(5);
    } finally {
      h.api['chain:save'] = orig;
      g.restore();
    }
  });

  it('delete waits for the save in flight (save, then delete), and a queued but unsent edit is dropped with it', async () => {
    const [id] = await seed(1);
    await store().openChain(id!);
    const orig = h.api['chain:save']!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.api['chain:save'] = async (i) => {
      await gate;
      return orig(i);
    };
    try {
      store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
      const p1 = flushChainSaves(); // in flight, blocked on the gate
      store().updateBoard(id!, (b) => ({ ...b, failOnHttpError: false })); // queued, never sent
      let deleted = false;
      const del = store().deleteChain(id!).then(() => (deleted = true));
      await new Promise((r) => setTimeout(r, 20));
      expect(h.calls.filter((c) => c.channel === 'chain:delete')).toHaveLength(0); // still waiting
      expect(deleted).toBe(false);
      release();
      await Promise.all([p1, del]);
      const order = h.calls.filter((c) => c.channel === 'chain:save' || c.channel === 'chain:delete').map((c) => c.channel);
      expect(order).toEqual(['chain:save', 'chain:delete']);
      expect(h.rows.has(id!)).toBe(false);
      expect(store().chains[id!]).toBeUndefined();
      expect(hasPendingSave(id!)).toBe(false);
    } finally {
      h.api['chain:save'] = orig;
    }
  });

  it('a failed save (main throws, e.g. a locked database) does not wedge the queue: the next edit saves, nothing stays pinned', async () => {
    vi.useFakeTimers();
    const orig = h.api['chain:save']!;
    let calls = 0;
    h.api['chain:save'] = async (i) => {
      if (++calls === 1) throw new Error('database is locked');
      return orig(i);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const [id] = await seed(1);
      await store().openChain(id!);
      store().updateBoard(id!, (b) => ({ ...b, stopOnFailure: false }));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      expect(hasPendingSave(id!)).toBe(false); // the failure did not leave the board pinned
      store().updateBoard(id!, (b) => ({ ...b, failOnHttpError: false }));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
      expect(calls).toBe(2);
      const saved = h.rows.get(id!)!.board as ChainBoard;
      expect(saved.failOnHttpError).toBe(false);
      expect(saved.stopOnFailure).toBe(false); // the first edit is in the board that went out second
      // A queued save behind a failing one still runs.
      calls = 0;
      store().updateBoard(id!, (b) => ({ ...b, nodes: boardWith(2).nodes }));
      const p1 = flushChainSaves();
      store().updateBoard(id!, (b) => ({ ...b, nodes: boardWith(3).nodes }));
      const p2 = flushChainSaves();
      await Promise.all([p1, p2]);
      expect((h.rows.get(id!)!.board as ChainBoard).nodes).toHaveLength(3);
    } finally {
      warn.mockRestore();
      h.api['chain:save'] = orig;
    }
  });
});

describe('reportChainError', () => {
  it('shows the error without its machine code', () => {
    const err = vi.mocked(toast.error);
    err.mockClear();
    reportChainError(new Error("Error invoking remote method 'chain:save': Error: CHAIN_BOARD_TOO_LARGE: The board is too large."), 'Could not save the chain');
    expect(err).toHaveBeenCalledTimes(1);
    expect(err.mock.calls[0]![0]).toBe('Could not save the chain');
    expect((err.mock.calls[0]![1] as Error).message).toBe('The board is too large.');
  });

  it('passes an error without a code through unchanged', () => {
    const err = vi.mocked(toast.error);
    err.mockClear();
    const e = new Error('Network down');
    reportChainError(e, 'Could not save the chain');
    expect(err.mock.calls[0]![1]).toBe(e);
  });
});

describe('F3 functional: beforeunload (runs last: it re-imports the store module)', () => {
  it('beforeunload flushes pending saves (listener registered once, no timer left behind)', async () => {
    vi.useFakeTimers();
    const listeners: Array<() => void> = [];
    const fakeWindow = { addEventListener: (t: string, fn: () => void) => t === 'beforeunload' && listeners.push(fn) };
    vi.stubGlobal('window', fakeWindow);
    vi.resetModules();
    const fresh = await import('./chain');
    vi.unstubAllGlobals();
    expect(listeners).toHaveLength(1);
    const id = await fresh.useChain.getState().createChain(WS, 'U', boardWith(1));
    fresh.__resetChainStoreForTests();
    h.calls.length = 0;
    await fresh.useChain.getState().loadList(WS);
    await fresh.useChain.getState().openChain(id);
    fresh.useChain.getState().updateBoard(id, (b) => ({ ...b, stopOnFailure: false }));
    listeners[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(saves()).toHaveLength(1);
    expect((h.rows.get(id)!.board as ChainBoard).stopOnFailure).toBe(false);
  });

});

describe('chain folders (UI-NAV-01)', () => {
  const folderOf = (id: string) => store().lists[WS]!.find((c) => c.id === id)?.folder;

  it('moveChain updates the summary at once and calls chain:setFolder; null ungroups', async () => {
    const [id] = await seed(1);
    const p = store().moveChain(id!, ' Auth ');
    expect(folderOf(id!)).toBe('Auth');
    await p;
    expect(h.calls.filter((c) => c.channel === 'chain:setFolder')).toEqual([
      { channel: 'chain:setFolder', input: { id, folder: 'Auth' } },
    ]);
    await store().moveChain(id!, 'Auth'); // unchanged: no call
    await store().moveChain(id!, null);
    expect(folderOf(id!)).toBeNull();
    expect(h.calls.filter((c) => c.channel === 'chain:setFolder')).toHaveLength(2);
  });

  it('a failed move rolls the summary back and reports', async () => {
    const [id] = await seed(1);
    h.state.failFolder = true;
    await store().moveChain(id!, 'Auth');
    expect(folderOf(id!) ?? null).toBeNull();
    expect(toast.error).toHaveBeenCalled();
  });

  it('createChain passes the folder through to main', async () => {
    await store().createChain(WS, 'In group', boardWith(1), 'Auth');
    expect(h.calls.find((c) => c.channel === 'chain:create')!.input.folder).toBe('Auth');
  });
});
