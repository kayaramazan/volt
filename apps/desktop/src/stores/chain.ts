// Saved request chains. A workspace can have any number of named chains;
// each one is a board (graph of requests). Chains persist to localStorage
// (writes debounced: dragging a node updates the board every frame) and save
// automatically. Run results live in memory only, keyed by chain.

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { rowId } from '@/lib/util';
import {
  emptyBoard,
  type ChainBoard,
  type ChainNode,
  type NodeRun,
  type RunSummary,
} from '@/lib/chain/types';
import { NODE_WIDTH } from '@/lib/chain/graph';

export interface SavedChain {
  id: string;
  workspaceId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  board: ChainBoard;
}

interface ChainState {
  chains: Record<string, SavedChain>;
  /** workspaceId → chain shown on the board. */
  activeChain: Record<string, string>;
  /** chainId → nodeId → last run of that node. */
  runs: Record<string, Record<string, NodeRun>>;
  summaries: Record<string, RunSummary | null>;
  running: Record<string, boolean>;

  /** Active chain for the workspace, creating (or migrating) one if needed. */
  ensureActiveChain: (workspaceId: string) => string;
  setActiveChain: (workspaceId: string, chainId: string) => void;
  createChain: (workspaceId: string, name?: string) => string;
  duplicateChain: (chainId: string) => string | null;
  renameChain: (chainId: string, name: string) => void;
  deleteChain: (chainId: string) => void;
  updateBoard: (chainId: string, fn: (b: ChainBoard) => ChainBoard) => void;

  setNodeRun: (chainId: string, nodeId: string, run: NodeRun) => void;
  clearRuns: (chainId: string) => void;
  setRunning: (chainId: string, running: boolean) => void;
  setSummary: (chainId: string, summary: RunSummary | null) => void;
}

/** Chains of one workspace, most recently edited first. */
export function chainsOf(chains: Record<string, SavedChain>, workspaceId: string): SavedChain[] {
  return Object.values(chains)
    .filter((c) => c.workspaceId === workspaceId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function nextUntitledName(existing: SavedChain[]): string {
  const taken = new Set(existing.map((c) => c.name));
  for (let i = existing.length + 1; ; i++) {
    const name = `Chain ${i}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * The original form-style chain kept an ordered step list in
 * `volt:chain:<workspaceId>`. Turn it into a left-to-right linked row once.
 */
function migrateFormChain(workspaceId: string): ChainBoard | null {
  const key = `volt:chain:${workspaceId}`;
  let steps: Array<{ id: string; requestId: string; extractPath?: string; extractGlobal?: string }>;
  try {
    steps = JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
  if (!Array.isArray(steps)) return null;
  const nodes: ChainNode[] = steps
    .filter((s) => s?.requestId)
    .map((s, i) => ({
      id: rowId('node'),
      requestId: s.requestId,
      x: i * (NODE_WIDTH + 90),
      y: 0,
      extracts:
        s.extractPath && s.extractGlobal
          ? [{ id: rowId('ex'), path: s.extractPath, variable: s.extractGlobal }]
          : [],
    }));
  const edges = nodes.slice(1).map((n, i) => ({
    id: rowId('edge'),
    source: nodes[i]!.id,
    target: n.id,
  }));
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  return nodes.length ? { ...emptyBoard(), nodes, edges } : null;
}

function newChain(workspaceId: string, name: string, board: ChainBoard = emptyBoard()): SavedChain {
  const now = Date.now();
  return { id: rowId('chain'), workspaceId, name, createdAt: now, updatedAt: now, board };
}

// Debounced localStorage writer.
const pending = new Map<string, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const debouncedStorage = {
  getItem: (name: string) => localStorage.getItem(name),
  setItem: (name: string, value: string) => {
    pending.set(name, value);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      for (const [k, v] of pending) localStorage.setItem(k, v);
      pending.clear();
      flushTimer = null;
    }, 300);
  },
  removeItem: (name: string) => localStorage.removeItem(name),
};
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    for (const [k, v] of pending) localStorage.setItem(k, v);
  });
}

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const next = { ...rec };
  delete next[key];
  return next;
}

type Persisted = { chains: Record<string, SavedChain>; activeChain: Record<string, string> };

export const useChain = create<ChainState>()(
  persist(
    (set, get) => ({
      chains: {},
      activeChain: {},
      runs: {},
      summaries: {},
      running: {},

      ensureActiveChain: (workspaceId) => {
        const { chains, activeChain } = get();
        const current = activeChain[workspaceId];
        if (current && chains[current]) return current;
        const mine = chainsOf(chains, workspaceId);
        if (mine[0]) {
          const id = mine[0].id;
          set((s) => ({ activeChain: { ...s.activeChain, [workspaceId]: id } }));
          return id;
        }
        const migrated = migrateFormChain(workspaceId);
        const chain = newChain(workspaceId, 'Chain 1', migrated ?? undefined);
        set((s) => ({
          chains: { ...s.chains, [chain.id]: chain },
          activeChain: { ...s.activeChain, [workspaceId]: chain.id },
        }));
        return chain.id;
      },

      setActiveChain: (workspaceId, chainId) =>
        set((s) => ({ activeChain: { ...s.activeChain, [workspaceId]: chainId } })),

      createChain: (workspaceId, name) => {
        const chain = newChain(
          workspaceId,
          name?.trim() || nextUntitledName(chainsOf(get().chains, workspaceId)),
        );
        set((s) => ({
          chains: { ...s.chains, [chain.id]: chain },
          activeChain: { ...s.activeChain, [workspaceId]: chain.id },
        }));
        return chain.id;
      },

      duplicateChain: (chainId) => {
        const src = get().chains[chainId];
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
        const copy = newChain(src.workspaceId, `${src.name} copy`, board);
        set((s) => ({
          chains: { ...s.chains, [copy.id]: copy },
          activeChain: { ...s.activeChain, [src.workspaceId]: copy.id },
        }));
        return copy.id;
      },

      renameChain: (chainId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((s) => {
          const c = s.chains[chainId];
          if (!c || c.name === trimmed) return s;
          return {
            chains: { ...s.chains, [chainId]: { ...c, name: trimmed, updatedAt: Date.now() } },
          };
        });
      },

      deleteChain: (chainId) => {
        const c = get().chains[chainId];
        if (!c) return;
        set((s) => {
          const chains = without(s.chains, chainId);
          const activeChain = { ...s.activeChain };
          if (activeChain[c.workspaceId] === chainId) {
            const next = chainsOf(chains, c.workspaceId)[0];
            if (next) activeChain[c.workspaceId] = next.id;
            else delete activeChain[c.workspaceId];
          }
          return {
            chains,
            activeChain,
            runs: without(s.runs, chainId),
            summaries: without(s.summaries, chainId),
          };
        });
      },

      updateBoard: (chainId, fn) =>
        set((s) => {
          const c = s.chains[chainId];
          if (!c) return s;
          return {
            chains: { ...s.chains, [chainId]: { ...c, board: fn(c.board), updatedAt: Date.now() } },
          };
        }),

      setNodeRun: (chainId, nodeId, run) =>
        set((s) => ({
          runs: { ...s.runs, [chainId]: { ...(s.runs[chainId] ?? {}), [nodeId]: run } },
        })),
      clearRuns: (chainId) =>
        set((s) => ({
          runs: { ...s.runs, [chainId]: {} },
          summaries: { ...s.summaries, [chainId]: null },
        })),
      setRunning: (chainId, running) =>
        set((s) => ({ running: { ...s.running, [chainId]: running } })),
      setSummary: (chainId, summary) =>
        set((s) => ({ summaries: { ...s.summaries, [chainId]: summary } })),
    }),
    {
      name: 'volt:chain-boards',
      version: 1,
      storage: createJSONStorage(() => debouncedStorage),
      partialize: (s): Persisted => ({ chains: s.chains, activeChain: s.activeChain }),
      // v0 stored a single board per workspace: { boards: { [workspaceId]: board } }.
      migrate: (persisted, version): Persisted => {
        if (version === 0) {
          const old = (persisted as { boards?: Record<string, ChainBoard> } | null)?.boards ?? {};
          const chains: Record<string, SavedChain> = {};
          const activeChain: Record<string, string> = {};
          for (const [workspaceId, board] of Object.entries(old)) {
            if (!board?.nodes?.length) continue;
            const c = newChain(workspaceId, 'Chain 1', board);
            chains[c.id] = c;
            activeChain[workspaceId] = c.id;
          }
          return { chains, activeChain };
        }
        return persisted as Persisted;
      },
    },
  ),
);
