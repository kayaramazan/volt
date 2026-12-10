// F3-02: one-off hand-over of the pre-F3-02 chain boards from renderer
// localStorage to main's SQLite (docs/decisions/F3.md, "Hand-over").
//
// Started at app start in idle time (startLegacyChainImport). It imports no
// chain module: it reads the raw zustand-persist payload under
// `volt:chain-boards` (v0 and v1 shapes), turns any `volt:chain:<ws>` form
// chain into a board for workspaces that have none, and hands everything to
// `chain:importLegacy`. Main validates, writes in one transaction and returns
// `idMap` (legacy id → board id), used once to seed the active chain.
//
// The localStorage keys are only read: never deleted or written, so a
// downgraded build still sees its boards as they were at hand-over.

import { voltApi } from '@/lib/volt-api';
import { rowId } from '@/lib/util';

export const LEGACY_BOARDS_KEY = 'volt:chain-boards';
const FORM_CHAIN_PREFIX = 'volt:chain:';
const ACTIVE_KEY = 'volt:chain-active';
/** Newest legacy `updatedAt` main has taken (skips the IPC on later starts). */
export const LEGACY_DONE_KEY = 'volt:chain-import.v1';

// Kept in sync with lib/chain/graph.ts NODE_WIDTH (not imported: no chain module here).
const FORM_STEP_GAP = 260 + 90;

export interface LegacyPayloadChain {
  id: string;
  workspaceId: string;
  name: string;
  createdAt?: number;
  updatedAt?: number;
  board: unknown;
}

interface Parsed {
  chains: LegacyPayloadChain[];
  activeChain: Record<string, string>;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

function readJson(storage: Storage, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null') as unknown;
  } catch {
    return null;
  }
}

/** The original form chain (`volt:chain:<ws>`: ordered steps) as a linked row. */
function formChainBoard(steps: unknown): unknown {
  if (!Array.isArray(steps)) return null;
  const valid = steps.filter(
    (s): s is { requestId: string; extractPath?: string; extractGlobal?: string } =>
      !!s && typeof (s as { requestId?: unknown }).requestId === 'string',
  );
  const nodes = valid.map((s, i) => ({
    id: rowId('node'),
    requestId: s.requestId,
    x: i * FORM_STEP_GAP,
    y: 0,
    extracts:
      s.extractPath && s.extractGlobal ? [{ id: rowId('ex'), path: s.extractPath, variable: s.extractGlobal }] : [],
  }));
  if (!nodes.length) return null;
  const edges = nodes.slice(1).map((n, i) => ({ id: rowId('edge'), source: nodes[i]!.id, target: n.id }));
  return { nodes, edges, stopOnFailure: true, failOnHttpError: true };
}

/** Everything the old store held, without changing localStorage. */
export function readLegacyChains(storage: Storage): Parsed {
  const out: Parsed = { chains: [], activeChain: {} };
  const persisted = readJson(storage, LEGACY_BOARDS_KEY) as {
    state?: { chains?: Record<string, LegacyPayloadChain>; activeChain?: Record<string, string>; boards?: Record<string, unknown> };
    version?: number;
  } | null;
  const state = persisted?.state;
  if (state?.chains && typeof state.chains === 'object') {
    for (const c of Object.values(state.chains)) if (c && typeof c === 'object') out.chains.push(c);
    if (state.activeChain && typeof state.activeChain === 'object') out.activeChain = { ...state.activeChain };
  } else if (state?.boards && typeof state.boards === 'object') {
    // v0: one board per workspace (the old store's migrate made it "Chain 1").
    for (const [workspaceId, board] of Object.entries(state.boards)) {
      if (!(board as { nodes?: unknown[] } | null)?.nodes?.length) continue;
      const id = `v0:${workspaceId}`;
      out.chains.push({ id, workspaceId, name: 'Chain 1', board });
      out.activeChain[workspaceId] = id;
    }
  }
  // Form chains: the old store converted one only when the workspace had no chain.
  const withChains = new Set(out.chains.map((c) => c.workspaceId));
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(FORM_CHAIN_PREFIX)) continue;
    const workspaceId = key.slice(FORM_CHAIN_PREFIX.length);
    if (!workspaceId || withChains.has(workspaceId)) continue;
    const board = formChainBoard(readJson(storage, key));
    if (!board) continue;
    const id = `form:${workspaceId}`;
    out.chains.push({ id, workspaceId, name: 'Chain 1', board });
    out.activeChain[workspaceId] ??= id;
  }
  return out;
}

const maxUpdatedAt = (chains: LegacyPayloadChain[]) =>
  chains.reduce((m, c) => Math.max(m, Number(c.updatedAt ?? 0) || 0), 0);

/**
 * Fingerprint of the raw legacy keys (length + FNV-1a), computed without
 * parsing anything. Equal to the one stored at the last hand-over = nothing
 * changed since, so later starts skip the JSON.parse entirely. null = no keys.
 */
export function legacyFingerprint(storage: Storage): string | null {
  const parts: string[] = [];
  const boards = storage.getItem(LEGACY_BOARDS_KEY);
  if (boards !== null) parts.push(LEGACY_BOARDS_KEY, boards);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(FORM_CHAIN_PREFIX)) continue;
    parts.push(key, storage.getItem(key) ?? '');
  }
  if (parts.length === 0) return null;
  let h = 0x811c9dc5;
  let len = 0;
  for (const p of parts) {
    len += p.length + 1;
    for (let i = 0; i < p.length; i++) {
      h ^= p.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x1f; // separator
    h = Math.imul(h, 0x01000193);
  }
  return `${len.toString(36)}.${(h >>> 0).toString(36)}`;
}

/** Marker value: `<newest updatedAt>|<fingerprint>` (older builds of this code wrote the number alone). */
function readMarker(storage: Storage): { newest: number; fp: string | null } | null {
  const done = storage.getItem(LEGACY_DONE_KEY);
  if (done === null) return null;
  const [newest, fp] = done.split('|');
  return { newest: Number(newest) || 0, fp: fp ?? null };
}

/**
 * Hand the legacy boards to main. Resolves when done (or nothing to do);
 * rejects when main refused the payload or the write threw.
 */
export async function importLegacyChains(storage: Storage): Promise<{ imported: number; incomplete: number } | null> {
  const fp = legacyFingerprint(storage);
  if (fp === null) return null; // no legacy keys at all
  const marker = readMarker(storage);
  if (marker?.fp === fp) return null; // handed over, untouched since: no parse
  const legacy = readLegacyChains(storage);
  const newest = maxUpdatedAt(legacy.chains);
  if (legacy.chains.length === 0 || (marker !== null && newest <= marker.newest)) {
    storage.setItem(LEGACY_DONE_KEY, `${Math.max(newest, marker?.newest ?? 0)}|${fp}`);
    return null;
  }

  const r = await voltApi['chain:importLegacy']({ chains: legacy.chains });
  // Seed the active chain per workspace from the old store (never overrides a choice made since).
  let active: Record<string, string> = {};
  try {
    active = (JSON.parse(storage.getItem(ACTIVE_KEY) ?? '{}') as Record<string, string>) ?? {};
  } catch {
    active = {};
  }
  let changed = false;
  for (const [ws, legacyId] of Object.entries(legacy.activeChain)) {
    const id = r.idMap[legacyId];
    if (id && !active[ws]) {
      active[ws] = id;
      changed = true;
    }
  }
  if (changed) storage.setItem(ACTIVE_KEY, JSON.stringify(active));
  storage.setItem(LEGACY_DONE_KEY, `${newest}|${fp}`);
  return { imported: r.imported + r.updated, incomplete: r.incomplete ?? 0 };
}

let started: Promise<void> | null = null;
let failed = false;
let incomplete = 0;

function run(): Promise<void> {
  started ??= importLegacyChains(localStorage).then(
    (r) => {
      incomplete = r?.incomplete ?? 0;
    },
    (e: unknown) => {
      // The old data stays in localStorage; the next start tries again.
      failed = true;
      console.warn('[chain] legacy hand-over failed:', e instanceof Error ? e.message : String(e));
    },
  );
  return started;
}

/** App start: run the hand-over once, in idle time. */
export function startLegacyChainImport(): void {
  if (started) return;
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
  if (ric) ric(() => void run());
  else void run();
}

/** Chain store: wait for the hand-over (running it now if idle time has not come yet). */
export function whenLegacyImportSettled(): Promise<void> {
  if (typeof localStorage === 'undefined') return Promise.resolve();
  return run();
}

/** True when this session's hand-over failed (the chain panel shows a neutral strip). */
export function legacyImportFailed(): boolean {
  return failed;
}

/**
 * Chains this session's hand-over could not move in full (not boards, or
 * damaged parts left out). The originals stay in localStorage.
 */
export function legacyImportIncomplete(): number {
  return incomplete;
}

/**
 * The chain panel's hand-over strip (first panel open of the session): the
 * import failed (retried next start), or some older chains were not moved in
 * full. null = nothing to say.
 */
export function handOverNotice(): string | null {
  if (failed) {
    return "Your older chains couldn't be moved yet. They are safe on this device. Chita will try again next time you start the app.";
  }
  if (incomplete === 0) return null;
  const n = incomplete === 1 ? '1 older chain' : `${incomplete} older chains`;
  return `${n} couldn't be moved in full: damaged parts were left out. The original data stays on this device.`;
}

/** Test hook. */
export function __resetLegacyImportForTests() {
  started = null;
  failed = false;
  incomplete = 0;
}
