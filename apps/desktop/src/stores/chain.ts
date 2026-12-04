// Saved request chains (F3-02, docs/decisions/F3.md and F3-ui.md).
//
// Main owns the boards (SQLite `chain_boards`, synced). This store is a cache:
//   - `lists`: summaries per workspace (`chain:list`), loaded when the chain
//     panel, the command palette or an MCP tool needs them;
//   - `chains`: the open boards, an LRU of at most MAX_OPEN_BOARDS. The board
//     being opened, active boards, placeholders, running boards and boards
//     with an unsaved edit are never evicted; when all are pinned the cache
//     goes over the cap until a pin goes away (shrinkCache).
// An empty workspace gets a placeholder board that lives only here: it is
// persisted (`chain:create`, keeping its id) by its first real edit, so just
// opening the panel writes nothing and syncs nothing. Viewers get none.
// Edits change the board in memory and save through `chain:save` on one
// one-shot debounce timer (SAVE_DEBOUNCE_MS), flushed on board unmount and
// `beforeunload`; saves of one board are serialized (enqueueSave). Pan/zoom
// goes to `chain:setViewport` on the same timer and never counts as a change.
// Run results live in memory only, keyed by chain.

import { create } from 'zustand';
import {
  CHAIN_BOARDS_MAX_PER_WORKSPACE,
  CHAIN_ERRORS,
  type ChainSummary,
  type ChainViewport,
} from '@volt/shared';

import { voltApi } from '@/lib/volt-api';
import { rowId } from '@/lib/util';
import { isReadOnlyError } from '@/lib/readonly';
import { emptyBoard, type ChainBoard, type NodeRun, type RunSummary } from '@/lib/chain/types';
import { whenLegacyImportSettled } from '@/lib/chain/legacy-import';
import { showReadOnlyHint } from '@/stores/readonly';
import { toast } from '@/stores/toasts';
import { withoutErrorCode } from '@/hooks/error-text';

export const MAX_OPEN_BOARDS = 8;
export const SAVE_DEBOUNCE_MS = 500;
/** workspaceId → active chain id (device-local, never synced). */
export const ACTIVE_CHAIN_KEY = 'volt:chain-active';

export interface SavedChain {
  id: string;
  workspaceId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** `updated_at` of the row this copy is based on (stale-save guard). */
  baseUpdatedAt: number;
  /** Graph + run settings. Never carries the viewport. */
  board: ChainBoard;
  /** Local pan/zoom (null = never moved: fit on open). */
  viewport: ChainViewport | null;
  /** Renderer-only board of an empty workspace; the first edit creates it in main. */
  placeholder?: boolean;
}

export type ChainNoticeKind = 'conflict' | 'stale';

export class ChainLimitError extends Error {
  constructor() {
    super(`This workspace has the maximum of ${CHAIN_BOARDS_MAX_PER_WORKSPACE} chains.`);
    this.name = 'ChainLimitError';
  }
}

interface ChainState {
  /** workspaceId → summaries, most recently edited first. Absent = not loaded. */
  lists: Record<string, ChainSummary[]>;
  /** Open boards (LRU, at most MAX_OPEN_BOARDS). */
  chains: Record<string, SavedChain>;
  /** chainId → loading the board failed ("Couldn't open this chain."). */
  loadError: Record<string, boolean>;
  /** workspaceId → chain shown on the board. */
  activeChain: Record<string, string>;
  /** The one inline strip under the chain header (at most one at a time). */
  notice: { chainId: string; kind: ChainNoticeKind } | null;
  /** chainId → last save hit the caps (CHAIN_BOARD_TOO_LARGE). */
  tooLarge: Record<string, boolean>;
  /** chainId → nodeId → last run of that node. */
  runs: Record<string, Record<string, NodeRun>>;
  summaries: Record<string, RunSummary | null>;
  running: Record<string, boolean>;

  loadList: (workspaceId: string) => Promise<ChainSummary[]>;
  /** Reload the list and every cached board of the workspace that changed in main. */
  refreshList: (workspaceId: string) => Promise<void>;
  /** The board, from the cache or main. null = it does not exist (or failed: see loadError). */
  openChain: (chainId: string) => Promise<SavedChain | null>;
  /** Active chain for the workspace, creating one when it has none and `canCreate`. */
  ensureActiveChain: (workspaceId: string, canCreate?: boolean) => Promise<string | null>;
  setActiveChain: (workspaceId: string, chainId: string) => void;
  /** `folder`: optional group name (null/absent = ungrouped). */
  createChain: (workspaceId: string, name?: string, board?: ChainBoard, folder?: string | null) => Promise<string>;
  duplicateChain: (chainId: string) => Promise<string | null>;
  renameChain: (chainId: string, name: string) => void;
  /** Move a chain into a group (null = ungrouped): optimistic summary update, rolled back on error. */
  moveChain: (chainId: string, folder: string | null) => Promise<void>;
  deleteChain: (chainId: string) => Promise<void>;
  updateBoard: (chainId: string, fn: (b: ChainBoard) => ChainBoard) => void;
  setViewport: (chainId: string, viewport: ChainViewport) => void;
  /** A pull overwrote this board's unsynced edits (sync:conflictDetected). */
  onConflict: (chainId: string) => Promise<void>;
  dismissNotice: () => void;

  setNodeRun: (chainId: string, nodeId: string, run: NodeRun) => void;
  clearRuns: (chainId: string) => void;
  setRunning: (chainId: string, running: boolean) => void;
  setSummary: (chainId: string, summary: RunSummary | null) => void;
}

/** Chains of one workspace (summaries), most recently edited first. */
export function chainsOf(lists: Record<string, ChainSummary[]>, workspaceId: string): ChainSummary[] {
  return lists[workspaceId] ?? EMPTY_LIST;
}
const EMPTY_LIST: ChainSummary[] = [];

export function nextUntitledName(existing: Array<{ name: string }>): string {
  const taken = new Set(existing.map((c) => c.name));
  for (let i = existing.length + 1; ; i++) {
    const name = `Chain ${i}`;
    if (!taken.has(name)) return name;
  }
}

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  if (!(key in rec)) return rec;
  const next = { ...rec };
  delete next[key];
  return next;
}

function readActive(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(ACTIVE_CHAIN_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeActive(active: Record<string, string>) {
  try {
    localStorage.setItem(ACTIVE_CHAIN_KEY, JSON.stringify(active));
  } catch {
    /* storage unavailable: the first chain opens next time */
  }
}

/** Create/duplicate/delete failure: cap toast, view-only hint, or an error toast. */
export function reportChainError(e: unknown, title: string): void {
  if (e instanceof ChainLimitError || errText(e).includes(CHAIN_ERRORS.limit)) {
    toast.info(new ChainLimitError().message);
  } else if (isReadOnlyError(e)) {
    showReadOnlyHint();
  } else {
    toast.error(title, withoutErrorCode(e));
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ─── Save queue: one one-shot timer, nothing written per drag move ─────────

interface PendingSave {
  name?: boolean;
  board?: boolean;
  viewport?: boolean;
}
const pending = new Map<string, PendingSave>();
const inFlight = new Set<string>();
/**
 * Per-board save chain: one save of a board reaches main at a time; a later
 * one waits and then sends the board as it is by then, based on the
 * `updated_at` the previous save returned (no false CHAIN_STALE).
 */
const saving = new Map<string, Promise<void>>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave(chainId: string, what: PendingSave) {
  pending.set(chainId, { ...pending.get(chainId), ...what });
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushChainSaves(), SAVE_DEBOUNCE_MS);
}

/** True while the board has an unsaved edit (queued or on its way to main). */
export function hasPendingSave(chainId: string): boolean {
  return pending.has(chainId) || inFlight.has(chainId) || saving.has(chainId);
}

function enqueueSave(chainId: string, what: PendingSave): Promise<void> {
  const prev = saving.get(chainId);
  const p = (prev ?? Promise.resolve()).then(() => saveOne(chainId, what)).catch((e: unknown) => {
    console.warn('[chain] save failed:', errText(e));
  });
  saving.set(chainId, p);
  void p.then(() => {
    if (saving.get(chainId) !== p) return;
    saving.delete(chainId);
    shrinkCache(); // the board may have been held in the cache only by this save
  });
  return p;
}

/** Send every queued save now (board unmount, beforeunload, tests). */
export async function flushChainSaves(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pending.size === 0) return;
  const batch = [...pending];
  pending.clear();
  await Promise.all(batch.map(([id, what]) => enqueueSave(id, what)));
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => void flushChainSaves());
}

/** Placeholder creations in flight: later saves of that board wait for it. */
const persisting = new Map<string, Promise<void>>();

/** First real edit of a placeholder: create it in main under the same id. */
async function persistPlaceholder(c: SavedChain): Promise<void> {
  try {
    const r = await voltApi['chain:create']({ id: c.id, workspaceId: c.workspaceId, name: c.name,
      board: c.board,
      folder: findSummary(c.id)?.folder ?? null,
    });
    useChain.setState((st) => {
      const cur = st.chains[c.id];
      return {
        chains: cur
          ? { ...st.chains, [c.id]: { ...cur, placeholder: false, createdAt: r.createdAt, updatedAt: r.updatedAt, baseUpdatedAt: r.updatedAt } }
          : st.chains,
        lists: st.lists[c.workspaceId]
          ? {
              ...st.lists,
              [c.workspaceId]: st.lists[c.workspaceId]!.map((x) =>
                x.id === c.id ? { ...x, name: r.name, updatedAt: r.updatedAt, nodeCount: r.nodeCount, edgeCount: r.edgeCount } : x,
              ),
            }
          : st.lists,
        tooLarge: without(st.tooLarge, c.id),
      };
    });
  } catch (e) {
    // Stays a placeholder; the next edit tries again.
    if (errText(e).includes(CHAIN_ERRORS.tooLarge)) {
      useChain.setState((st) => ({ tooLarge: { ...st.tooLarge, [c.id]: true } }));
    } else {
      reportChainError(e, 'Could not save the chain');
    }
  }
}

async function saveOne(chainId: string, what: PendingSave): Promise<void> {
  await persisting.get(chainId);
  const s = useChain.getState();
  const c = s.chains[chainId];
  const summary = c ? undefined : findSummary(chainId);
  if (c?.placeholder) {
    if (!what.board && !what.name) return;
    const p = persistPlaceholder(c);
    persisting.set(chainId, p);
    inFlight.add(chainId);
    try {
      await p;
    } finally {
      persisting.delete(chainId);
      inFlight.delete(chainId);
    }
    // Pan/zoom done while it was a placeholder is written once the row exists.
    const now = useChain.getState().chains[chainId];
    if (now && !now.placeholder && now.viewport) scheduleSave(chainId, { viewport: true });
    return;
  }
  inFlight.add(chainId);
  try {
    if (what.viewport && c?.viewport) {
      await voltApi['chain:setViewport']({ id: chainId, viewport: c.viewport });
    }
    if (!what.board && !what.name) return;
    const base = c?.baseUpdatedAt ?? summary?.updatedAt;
    const name = c?.name ?? summary?.name;
    if (base === undefined) return;
    const r = await voltApi['chain:save']({
      id: chainId,
      ...(what.name && name !== undefined && { name }),
      ...(what.board && c && { board: c.board }),
      baseUpdatedAt: base,
    });
    useChain.setState((st) => {
      const cur = st.chains[chainId];
      const ws = cur?.workspaceId ?? summary?.workspaceId;
      return {
        chains: cur ? { ...st.chains, [chainId]: { ...cur, baseUpdatedAt: r.updatedAt, updatedAt: r.updatedAt } } : st.chains,
        lists:
          ws && st.lists[ws]
            ? {
                ...st.lists,
                [ws]: sortList(
                  st.lists[ws]!.map((x) =>
                    x.id === chainId
                      ? {
                          ...x,
                          name: cur?.name ?? x.name,
                          nodeCount: cur?.board.nodes.length ?? x.nodeCount,
                          edgeCount: cur?.board.edges.length ?? x.edgeCount,
                          updatedAt: r.updatedAt,
                          localOnly: r.localOnly ?? x.localOnly,
                        }
                      : x,
                  ),
                ),
              }
            : st.lists,
        tooLarge: without(st.tooLarge, chainId),
      };
    });
  } catch (e) {
    await onSaveError(chainId, e);
  } finally {
    inFlight.delete(chainId);
  }
}

async function onSaveError(chainId: string, e: unknown) {
  const msg = errText(e);
  const st = useChain.getState();
  if (msg.includes(CHAIN_ERRORS.tooLarge)) {
    // The edit stays on screen, unsaved; the next successful save clears it.
    useChain.setState((s) => ({ tooLarge: { ...s.tooLarge, [chainId]: true } }));
    return;
  }
  if (msg.includes(CHAIN_ERRORS.stale)) {
    await reloadChain(chainId);
    const ws = useChain.getState().chains[chainId]?.workspaceId;
    if (ws && useChain.getState().activeChain[ws] === chainId) {
      useChain.setState({ notice: { chainId, kind: 'stale' } });
    }
    return;
  }
  if (isReadOnlyError(e)) {
    showReadOnlyHint();
    await reloadChain(chainId);
    return;
  }
  if (msg.includes(CHAIN_ERRORS.notFound)) {
    dropChain(chainId, st.chains[chainId]?.workspaceId);
    return;
  }
  console.warn('[chain] save failed:', msg);
}

function placeholderSummary(c: SavedChain): ChainSummary {
  return {
    id: c.id,
    workspaceId: c.workspaceId,
    name: c.name,
    updatedAt: c.updatedAt,
    nodeCount: c.board.nodes.length,
    edgeCount: c.board.edges.length,
  };
}

function findSummary(chainId: string): ChainSummary | undefined {
  for (const list of Object.values(useChain.getState().lists)) {
    const hit = list.find((c) => c.id === chainId);
    if (hit) return hit;
  }
  return undefined;
}

const sortList = (list: ChainSummary[]) => [...list].sort((a, b) => b.updatedAt - a.updatedAt);

// ─── LRU of open boards ────────────────────────────────────────────────────

/** Most recently used first. Ids only; bounded by MAX_OPEN_BOARDS (+ pinned ones). */
let lru: string[] = [];

function touch(chainId: string) {
  lru = [chainId, ...lru.filter((x) => x !== chainId)];
}

/**
 * Drop least recently used boards beyond the cap. Never dropped: `keep` (the
 * board being opened), an active board, a placeholder, a running board or one
 * with an unsaved edit. When everything is pinned the cache stays over the
 * cap for a while; shrinkCache() trims it once a pin goes away.
 */
function evict(
  state: Pick<ChainState, 'chains' | 'running' | 'runs' | 'summaries' | 'activeChain'>,
  keep?: string,
) {
  let { chains, runs, summaries } = state;
  let count = Object.keys(chains).length;
  if (count <= MAX_OPEN_BOARDS) return { chains, runs, summaries };
  const active = new Set(Object.values(state.activeChain));
  for (let i = lru.length - 1; i >= 0 && count > MAX_OPEN_BOARDS; i--) {
    const id = lru[i]!;
    if (id === keep || active.has(id)) continue;
    // A placeholder exists nowhere else, so it is never dropped from memory.
    if (!chains[id] || chains[id].placeholder || state.running[id] || hasPendingSave(id)) continue;
    chains = without(chains, id);
    runs = without(runs, id);
    summaries = without(summaries, id);
    lru = lru.filter((x) => x !== id);
    count--;
  }
  return { chains, runs, summaries };
}

/** Trim the cache back to the cap after a pin went away (save landed, run ended). */
function shrinkCache() {
  const s = useChain.getState();
  if (Object.keys(s.chains).length <= MAX_OPEN_BOARDS) return;
  const next = evict(s, lru[0]);
  if (next.chains !== s.chains) useChain.setState(next);
}

function putChain(c: SavedChain) {
  touch(c.id);
  useChain.setState((s) => {
    const loadError = without(s.loadError, c.id);
    return { ...evict({ ...s, chains: { ...s.chains, [c.id]: c } }, c.id), loadError };
  });
}

function dropChain(chainId: string, workspaceId: string | undefined) {
  pending.delete(chainId);
  lru = lru.filter((x) => x !== chainId);
  useChain.setState((s) => ({
    chains: without(s.chains, chainId),
    runs: without(s.runs, chainId),
    summaries: without(s.summaries, chainId),
    tooLarge: without(s.tooLarge, chainId),
    notice: s.notice?.chainId === chainId ? null : s.notice,
    lists:
      workspaceId && s.lists[workspaceId]
        ? { ...s.lists, [workspaceId]: s.lists[workspaceId]!.filter((x) => x.id !== chainId) }
        : s.lists,
  }));
}

type Loaded = NonNullable<Awaited<ReturnType<(typeof voltApi)['chain:get']>>>;

function fromMain(r: Loaded, prev?: SavedChain): SavedChain {
  const b = (r.board ?? {}) as Partial<ChainBoard>;
  const board: ChainBoard = {
    ...emptyBoard(),
    ...b,
    nodes: Array.isArray(b.nodes) ? b.nodes : [],
    edges: Array.isArray(b.edges) ? b.edges : [],
  };
  delete board.viewport;
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    name: r.name,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    baseUpdatedAt: r.updatedAt,
    board,
    viewport: prev?.viewport ?? r.viewport,
  };
}

/** Replace a cached board with main's copy (pull, restore, CHAIN_STALE). */
async function reloadChain(chainId: string): Promise<void> {
  pending.delete(chainId);
  const r = await voltApi['chain:get']({ id: chainId }).catch(() => null);
  const prev = useChain.getState().chains[chainId];
  if (!r) {
    dropChain(chainId, prev?.workspaceId);
    return;
  }
  const next = fromMain(r, prev);
  useChain.setState((s) => {
    if (!s.chains[chainId]) return s;
    // Results of nodes that vanished go; a running chain keeps its snapshot.
    let runs = s.runs;
    const nodeRuns = s.runs[chainId];
    if (nodeRuns && !s.running[chainId]) {
      const ids = new Set(next.board.nodes.map((n) => n.id));
      runs = { ...s.runs, [chainId]: Object.fromEntries(Object.entries(nodeRuns).filter(([id]) => ids.has(id))) };
    }
    return { chains: { ...s.chains, [chainId]: next }, runs };
  });
}

/** An untouched placeholder (no edit queued or on its way). */
const untouchedPlaceholder = (c: SavedChain) => !!c.placeholder && !hasPendingSave(c.id);

/** Drop a workspace's untouched placeholders (a real board appeared). */
function dropUntouchedPlaceholders(workspaceId: string) {
  for (const c of Object.values(useChain.getState().chains)) {
    if (c.workspaceId === workspaceId && untouchedPlaceholder(c)) dropChain(c.id, workspaceId);
  }
}
const loadingBoards = new Map<string, Promise<SavedChain | null>>();
let activeLoaded = false;

export const useChain = create<ChainState>()((set, get) => ({
  lists: {},
  chains: {},
  loadError: {},
  activeChain: {},
  notice: null,
  tooLarge: {},
  runs: {},
  summaries: {},
  running: {},

  loadList: async (workspaceId) => {
    // The one-off localStorage hand-over must land first, or an empty
    // workspace would get a fresh "Chain 1" next to the imported boards.
    await whenLegacyImportSettled();
    if (!activeLoaded) {
      activeLoaded = true;
      set((s) => ({ activeChain: { ...readActive(), ...s.activeChain } }));
    }
    const fromMain = await voltApi['chain:list']({ workspaceId });
    if (fromMain.length > 0) dropUntouchedPlaceholders(workspaceId);
    // A placeholder (or one being created right now) is not in main's list yet.
    const known = new Set(fromMain.map((c) => c.id));
    const local = Object.values(get().chains)
      .filter((c) => c.workspaceId === workspaceId && c.placeholder && !known.has(c.id))
      .map((c) => placeholderSummary(c));
    const list = [...local, ...fromMain];
    set((s) => ({ lists: { ...s.lists, [workspaceId]: list } }));
    return list;
  },

  refreshList: async (workspaceId) => {
    const list = await get().loadList(workspaceId);
    const byId = new Map(list.map((c) => [c.id, c]));
    for (const c of Object.values(get().chains)) {
      if (c.workspaceId !== workspaceId || c.placeholder || hasPendingSave(c.id)) continue;
      const summary = byId.get(c.id);
      if (!summary) dropChain(c.id, workspaceId);
      else if (summary.updatedAt !== c.baseUpdatedAt) await reloadChain(c.id);
    }
  },

  openChain: async (chainId) => {
    const cached = get().chains[chainId];
    if (cached) {
      touch(chainId);
      return cached;
    }
    const inProgress = loadingBoards.get(chainId);
    if (inProgress) return inProgress;
    const p = voltApi['chain:get']({ id: chainId }).then(
      (r) => {
        if (!r) return null;
        const c = fromMain(r);
        putChain(c);
        return c;
      },
      (e: unknown) => {
        console.warn('[chain] load failed:', errText(e));
        set((s) => ({ loadError: { ...s.loadError, [chainId]: true } }));
        return null;
      },
    );
    loadingBoards.set(chainId, p);
    try {
      return await p;
    } finally {
      loadingBoards.delete(chainId);
    }
  },

  ensureActiveChain: async (workspaceId, canCreate = true) => {
    const list = get().lists[workspaceId] ?? (await get().loadList(workspaceId));
    const current = get().activeChain[workspaceId];
    if (current && list.some((c) => c.id === current)) return current;
    if (list[0]) {
      get().setActiveChain(workspaceId, list[0].id);
      return list[0].id;
    }
    if (!canCreate) return null;
    // Empty workspace: a placeholder in memory only. Nothing is written
    // (not even the active-chain key) until its first edit.
    const existing = Object.values(get().chains).find((c) => c.workspaceId === workspaceId && c.placeholder);
    const ph: SavedChain = existing ?? {
      id: globalThis.crypto.randomUUID(),
      workspaceId,
      name: nextUntitledName([]),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      baseUpdatedAt: 0,
      board: emptyBoard(),
      viewport: null,
      placeholder: true,
    };
    if (!existing) putChain(ph);
    set((s) => ({
      lists: {
        ...s.lists,
        [workspaceId]: [...(s.lists[workspaceId] ?? []).filter((x) => x.id !== ph.id), placeholderSummary(ph)],
      },
      activeChain: { ...s.activeChain, [workspaceId]: ph.id },
    }));
    return ph.id;
  },

  setActiveChain: (workspaceId, chainId) => {
    set((s) => {
      if (s.activeChain[workspaceId] === chainId) return s;
      const activeChain = { ...s.activeChain, [workspaceId]: chainId };
      writeActive(activeChain);
      // Both strips clear on switching boards.
      return { activeChain, notice: null };
    });
  },

  createChain: async (workspaceId, name, board, folder) => {
    const list = get().lists[workspaceId] ?? (await get().loadList(workspaceId));
    if (list.length >= CHAIN_BOARDS_MAX_PER_WORKSPACE) throw new ChainLimitError();
    const b = board ?? emptyBoard();
    const r = await voltApi['chain:create']({
      workspaceId,
      name: name?.trim() || nextUntitledName(list),
      board: b,
      folder: folder ?? null,
    });
    dropUntouchedPlaceholders(workspaceId);
    const chain: SavedChain = {
      id: r.id,
      workspaceId,
      name: r.name,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      baseUpdatedAt: r.updatedAt,
      board: b,
      viewport: null,
    };
    set((s) => ({
      lists: {
        ...s.lists,
        [workspaceId]: [
          {
            id: r.id,
            workspaceId,
            name: r.name,
            updatedAt: r.updatedAt,
            nodeCount: r.nodeCount,
            edgeCount: r.edgeCount,
            folder: r.folder ?? null,
          },
          ...(s.lists[workspaceId] ?? []),
        ],
      },
    }));
    putChain(chain);
    get().setActiveChain(workspaceId, chain.id);
    return chain.id;
  },

  duplicateChain: async (chainId) => {
    const src = await get().openChain(chainId);
    if (!src) return null;
    // Fresh node/edge ids so run results never bleed between copies.
    const ids = new Map(src.board.nodes.map((n) => [n.id, rowId('node')]));
    const board: ChainBoard = {
      ...src.board,
      nodes: src.board.nodes.map((n) => ({
        ...n,
        id: ids.get(n.id)!,
        extracts: n.extracts.map((x) => ({ ...x, id: rowId('ex') })),
      })),
      edges: src.board.edges.map((e) => ({
        id: rowId('edge'),
        source: ids.get(e.source)!,
        target: ids.get(e.target)!,
      })),
    };
    return get().createChain(src.workspaceId, `${src.name} copy`, board, findSummary(chainId)?.folder ?? null);
  },

  renameChain: (chainId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const c = get().chains[chainId];
    const summary = c ? undefined : findSummary(chainId);
    const ws = c?.workspaceId ?? summary?.workspaceId;
    if ((c?.name ?? summary?.name) === trimmed || !ws) return;
    set((s) => ({
      chains: c ? { ...s.chains, [chainId]: { ...c, name: trimmed } } : s.chains,
      lists: s.lists[ws]
        ? { ...s.lists, [ws]: s.lists[ws]!.map((x) => (x.id === chainId ? { ...x, name: trimmed } : x)) }
        : s.lists,
    }));
    scheduleSave(chainId, { name: true });
  },

  moveChain: async (chainId, folder) => {
    const summary = findSummary(chainId);
    if (!summary) return;
    const next = folder?.trim() ? folder.trim() : null;
    const prev = summary.folder ?? null;
    if (next === prev) return;
    const ws = summary.workspaceId;
    const apply = (value: string | null) =>
      set((s) => ({
        lists: s.lists[ws]
          ? { ...s.lists, [ws]: s.lists[ws]!.map((x) => (x.id === chainId ? { ...x, folder: value } : x)) }
          : s.lists,
      }));
    apply(next);
    // A placeholder only lives here; its first edit persists it with this folder.
    if (get().chains[chainId]?.placeholder) return;
    try {
      await persisting.get(chainId);
      await voltApi['chain:setFolder']({ id: chainId, folder: next });
    } catch (e) {
      apply(prev);
      reportChainError(e, 'Could not move the chain');
    }
  },

  deleteChain: async (chainId) => {
    const ws = get().chains[chainId]?.workspaceId ?? findSummary(chainId)?.workspaceId;
    pending.delete(chainId);
    await persisting.get(chainId);
    await saving.get(chainId);
    // A placeholder that was never persisted only lives here.
    if (!get().chains[chainId]?.placeholder) await voltApi['chain:delete']({ id: chainId });
    dropChain(chainId, ws);
    if (ws && get().activeChain[ws] === chainId) {
      const next = get().lists[ws]?.[0];
      set((s) => {
        const activeChain = { ...s.activeChain };
        if (next) activeChain[ws] = next.id;
        else delete activeChain[ws];
        writeActive(activeChain);
        return { activeChain };
      });
    }
  },

  updateBoard: (chainId, fn) => {
    const c = get().chains[chainId];
    if (!c) return;
    const board = fn(c.board);
    if (board === c.board) return;
    touch(chainId);
    set((s) => ({ chains: { ...s.chains, [chainId]: { ...c, board } } }));
    scheduleSave(chainId, { board: true });
  },

  setViewport: (chainId, viewport) => {
    const c = get().chains[chainId];
    if (!c) return;
    const v = c.viewport;
    if (v && v.x === viewport.x && v.y === viewport.y && v.zoom === viewport.zoom) return;
    // Board identity is kept, so nothing that renders the board re-renders.
    set((s) => ({ chains: { ...s.chains, [chainId]: { ...c, viewport } } }));
    // A placeholder's pan/zoom stays in memory: panning alone creates nothing.
    if (!c.placeholder) scheduleSave(chainId, { viewport: true });
  },

  onConflict: async (chainId) => {
    const c = get().chains[chainId];
    if (!c) return;
    await reloadChain(chainId);
    if (get().activeChain[c.workspaceId] === chainId) set({ notice: { chainId, kind: 'conflict' } });
  },

  dismissNotice: () => set({ notice: null }),

  setNodeRun: (chainId, nodeId, run) =>
    set((s) => ({
      runs: { ...s.runs, [chainId]: { ...(s.runs[chainId] ?? {}), [nodeId]: run } },
    })),
  clearRuns: (chainId) =>
    set((s) => ({
      runs: { ...s.runs, [chainId]: {} },
      summaries: { ...s.summaries, [chainId]: null },
    })),
  setRunning: (chainId, running) => {
    set((s) => ({ running: { ...s.running, [chainId]: running } }));
    if (!running) shrinkCache();
  },
  setSummary: (chainId, summary) => set((s) => ({ summaries: { ...s.summaries, [chainId]: summary } })),
}));

/** Test hook: reset module state between tests. */
export function __resetChainStoreForTests() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  pending.clear();
  inFlight.clear();
  saving.clear();
  persisting.clear();
  loadingBoards.clear();
  lru = [];
  activeLoaded = false;
  useChain.setState({
    lists: {},
    chains: {},
    loadError: {},
    activeChain: {},
    notice: null,
    tooLarge: {},
    runs: {},
    summaries: {},
    running: {},
  });
}
