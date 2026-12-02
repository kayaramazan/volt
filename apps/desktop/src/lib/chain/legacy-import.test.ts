// F3-02: the renderer half of the localStorage hand-over. It reads the old
// store's payload without importing the chain store, never changes it, and
// seeds the active chain once from main's idMap.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  importLegacy: vi.fn(async (_i: { chains: Array<{ id: string }> }) => ({
    imported: 0,
    updated: 0,
    skipped: 0,
    idMap: {} as Record<string, string>,
  })),
}));
vi.mock('@/lib/volt-api', () => ({ voltApi: { 'chain:importLegacy': h.importLegacy } }));

import {
  LEGACY_BOARDS_KEY,
  LEGACY_DONE_KEY,
  __resetLegacyImportForTests,
  handOverNotice,
  importLegacyChains,
  legacyFingerprint,
  readLegacyChains,
  whenLegacyImportSettled,
} from './legacy-import';

class MemStorage {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const board = { nodes: [{ id: 'n', requestId: 'r', x: 1, y: 2, extracts: [] }], edges: [], stopOnFailure: true, failOnHttpError: true };
const v1Payload = JSON.stringify({
  state: {
    chains: {
      'chain-a': { id: 'chain-a', workspaceId: 'w1', name: 'A', createdAt: 1, updatedAt: 10, board },
      'chain-b': { id: 'chain-b', workspaceId: 'w1', name: 'B', createdAt: 1, updatedAt: 20, board },
    },
    activeChain: { w1: 'chain-b' },
  },
  version: 1,
});

let storage: MemStorage;
beforeEach(() => {
  storage = new MemStorage();
  h.importLegacy.mockClear();
});

describe('readLegacyChains', () => {
  it('reads v1 chains, v0 boards and form chains (only for workspaces without chains)', () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    storage.setItem('volt:chain:w1', JSON.stringify([{ requestId: 'x' }])); // w1 has chains: ignored
    storage.setItem('volt:chain:w2', JSON.stringify([{ requestId: 'r1', extractPath: 'a.b', extractGlobal: 'tok' }, { requestId: 'r2' }]));
    const out = readLegacyChains(storage);
    expect(out.chains.map((c) => c.id)).toEqual(['chain-a', 'chain-b', 'form:w2']);
    const form = out.chains[2]!.board as { nodes: Array<{ requestId: string; extracts: unknown[] }>; edges: unknown[] };
    expect(form.nodes.map((n) => n.requestId)).toEqual(['r1', 'r2']);
    expect(form.nodes[0]!.extracts).toEqual([{ id: expect.any(String), path: 'a.b', variable: 'tok' }]);
    expect(form.edges).toHaveLength(1);
    expect(out.activeChain).toEqual({ w1: 'chain-b', w2: 'form:w2' });

    const v0 = new MemStorage();
    v0.setItem(LEGACY_BOARDS_KEY, JSON.stringify({ state: { boards: { w3: board, w4: { nodes: [] } } }, version: 0 }));
    expect(readLegacyChains(v0).chains).toEqual([{ id: 'v0:w3', workspaceId: 'w3', name: 'Chain 1', board }]);
  });
});

describe('importLegacyChains', () => {
  it('hands every chain to main, remaps the active chain, and never touches the legacy keys', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    storage.setItem('volt:chain:w9', JSON.stringify([{ requestId: 'r' }]));
    const before = new Map(storage.map);
    h.importLegacy.mockResolvedValueOnce({ imported: 3, updated: 0, skipped: 0, idMap: { 'chain-a': 'uuid-a', 'chain-b': 'uuid-b', 'form:w9': 'uuid-f' } });

    expect(await importLegacyChains(storage)).toEqual({ imported: 3, incomplete: 0 });
    expect(h.importLegacy).toHaveBeenCalledTimes(1);
    expect(h.importLegacy.mock.calls[0]![0].chains.map((c) => c.id)).toEqual(['chain-a', 'chain-b', 'form:w9']);
    expect(JSON.parse(storage.getItem('volt:chain-active')!)).toEqual({ w1: 'uuid-b', w9: 'uuid-f' });
    // The old data is exactly as it was.
    for (const [k, v] of before) expect(storage.getItem(k)).toBe(v);

    // Second start: nothing newer than what main took, no IPC.
    expect(await importLegacyChains(storage)).toBeNull();
    expect(h.importLegacy).toHaveBeenCalledTimes(1);
    expect(storage.getItem(LEGACY_DONE_KEY)).toMatch(/^20\|/);
  });

  it('a downgraded build edited a chain: it is handed over again; a choice made since is kept', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    storage.setItem(LEGACY_DONE_KEY, '20');
    storage.setItem('volt:chain-active', JSON.stringify({ w1: 'picked-later' }));
    const edited = JSON.parse(v1Payload) as { state: { chains: Record<string, { updatedAt: number }> } };
    edited.state.chains['chain-a']!.updatedAt = 99;
    storage.setItem(LEGACY_BOARDS_KEY, JSON.stringify(edited));
    h.importLegacy.mockResolvedValueOnce({ imported: 0, updated: 1, skipped: 0, idMap: { 'chain-a': 'uuid-a', 'chain-b': 'uuid-b' } });
    expect(await importLegacyChains(storage)).toEqual({ imported: 1, incomplete: 0 });
    expect(JSON.parse(storage.getItem('volt:chain-active')!)).toEqual({ w1: 'picked-later' });
    expect(storage.getItem(LEGACY_DONE_KEY)).toMatch(/^99\|/);
  });

  it('a failure leaves everything in place so the next start tries again', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    h.importLegacy.mockRejectedValueOnce(new Error('disk full'));
    await expect(importLegacyChains(storage)).rejects.toThrow('disk full');
    expect(storage.getItem(LEGACY_DONE_KEY)).toBeNull();
    expect(storage.getItem(LEGACY_BOARDS_KEY)).toBe(v1Payload);
  });

  it('once handed over, later starts skip JSON.parse entirely (raw fingerprint); a changed key is read again', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    h.importLegacy.mockResolvedValueOnce({ imported: 2, updated: 0, skipped: 0, idMap: {} });
    await importLegacyChains(storage);
    const parse = vi.spyOn(JSON, 'parse');
    try {
      expect(await importLegacyChains(storage)).toBeNull();
      expect(parse).not.toHaveBeenCalled();
      // An older-format marker (number only) still works: one parse, then the fingerprint is stored.
      storage.setItem(LEGACY_DONE_KEY, '20');
      expect(await importLegacyChains(storage)).toBeNull();
      expect(parse).toHaveBeenCalled();
      parse.mockClear();
      expect(await importLegacyChains(storage)).toBeNull();
      expect(parse).not.toHaveBeenCalled();
      // A downgraded build wrote a form chain: the keys changed, so they are read again.
      storage.setItem('volt:chain:w5', JSON.stringify([{ requestId: 'r' }]));
      await importLegacyChains(storage);
      expect(parse).toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
    expect(h.importLegacy).toHaveBeenCalledTimes(1); // form chain has updatedAt 0 <= marker: no IPC
  });

  it('hand-over strip: shown with the count when main reports chains not moved in full; not shown for a clean import; failure text on error', async () => {
    const mem = new MemStorage();
    vi.stubGlobal('localStorage', mem);
    try {
      mem.setItem(LEGACY_BOARDS_KEY, v1Payload);
      __resetLegacyImportForTests();
      h.importLegacy.mockResolvedValueOnce({ imported: 2, updated: 0, skipped: 0, idMap: {}, incomplete: 2 } as never);
      await whenLegacyImportSettled();
      expect(handOverNotice()).toBe("2 older chains couldn't be moved in full: damaged parts were left out. The original data stays on this device.");

      mem.map.clear();
      mem.setItem(LEGACY_BOARDS_KEY, v1Payload);
      __resetLegacyImportForTests();
      h.importLegacy.mockResolvedValueOnce({ imported: 2, updated: 0, skipped: 0, idMap: {}, incomplete: 0 } as never);
      await whenLegacyImportSettled();
      expect(handOverNotice()).toBeNull();

      mem.map.clear();
      mem.setItem(LEGACY_BOARDS_KEY, v1Payload);
      __resetLegacyImportForTests();
      h.importLegacy.mockRejectedValueOnce(new Error('disk full'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await whenLegacyImportSettled();
      expect(handOverNotice()).toMatch(/couldn't be moved yet/);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      __resetLegacyImportForTests();
    }
  });

  it('no legacy data: no IPC at all', async () => {
    expect(await importLegacyChains(storage)).toBeNull();
    expect(h.importLegacy).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-02)
// ─────────────────────────────────────────────────────────
describe('F3 functional: odd and hostile localStorage payloads', () => {
  it('corrupted JSON under volt:chain-boards or a form key: no throw, no IPC, nothing written, other form chains still read', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, '{"state": {"chains": {oops');
    storage.setItem('volt:chain:wA', 'not json');
    storage.setItem('volt:chain:wB', JSON.stringify({ not: 'an array' }));
    storage.setItem('volt:chain:wC', JSON.stringify([{ nope: 1 }, null, 5, { requestId: 7 }])); // no valid steps
    storage.setItem('volt:chain:wD', JSON.stringify([{ requestId: 'ok' }]));
    const before = new Map(storage.map);
    expect(readLegacyChains(storage).chains.map((c) => c.id)).toEqual(['form:wD']);
    h.importLegacy.mockResolvedValueOnce({ imported: 1, updated: 0, skipped: 0, idMap: { 'form:wD': 'uuid-d' } });
    await importLegacyChains(storage);
    for (const [k, v] of before) expect(storage.getItem(k)).toBe(v); // old keys untouched
    expect(JSON.parse(storage.getItem('volt:chain-active')!)).toEqual({ wD: 'uuid-d' });
  });

  it('the payload keys are never written or removed, even when main reports skipped chains; only the two new markers appear', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    storage.setItem('volt:chain:w2', JSON.stringify([{ requestId: 'r' }]));
    const before = new Map(storage.map);
    h.importLegacy.mockResolvedValueOnce({ imported: 1, updated: 0, skipped: 2, idMap: {} });
    await importLegacyChains(storage);
    for (const [k, v] of before) expect(storage.getItem(k)).toBe(v);
    expect([...storage.map.keys()].filter((k) => !before.has(k)).sort()).toEqual([LEGACY_DONE_KEY]);
  });

  it('empty chains object, empty state, array instead of object and null entries do not throw', () => {
    for (const payload of [
      { state: { chains: {}, activeChain: {} }, version: 1 },
      { state: {}, version: 1 },
      { state: { chains: [] }, version: 1 },
      { state: { chains: { a: null, b: 'x', c: 3 } }, version: 1 },
      null,
      [],
    ]) {
      const s = new MemStorage();
      s.setItem(LEGACY_BOARDS_KEY, JSON.stringify(payload));
      expect(() => readLegacyChains(s)).not.toThrow();
    }
  });

  it('main failing after the write (storage quota on the marker): the error surfaces, a retry is harmless (main is idempotent)', async () => {
    storage.setItem(LEGACY_BOARDS_KEY, v1Payload);
    h.importLegacy.mockResolvedValue({ imported: 2, updated: 0, skipped: 0, idMap: { 'chain-a': 'u-a', 'chain-b': 'u-b' } });
    const failing = Object.assign(Object.create(storage), {
      setItem: (k: string, v: string) => {
        if (k === LEGACY_DONE_KEY) throw new Error('QuotaExceededError');
        storage.setItem(k, v);
      },
    });
    await expect(importLegacyChains(failing)).rejects.toThrow('QuotaExceededError');
    expect(h.importLegacy).toHaveBeenCalledTimes(1);
    await importLegacyChains(storage); // next start
    expect(h.importLegacy).toHaveBeenCalledTimes(2);
    expect(storage.getItem(LEGACY_BOARDS_KEY)).toBe(v1Payload);
  });

  it('a payload with 200 large chains: the hand-over parse is quick, and later starts only fingerprint the raw keys: reports the cost', () => {
    const big = (k: number) => ({
      nodes: Array.from({ length: 300 }, (_, i) => ({ id: `n${k}-${i}`, requestId: `r${i}`, x: i, y: 0, extracts: [], overrides: { headers: [{ id: 'h', key: 'K', value: 'v'.repeat(100) }] } })),
      edges: [],
      stopOnFailure: true,
      failOnHttpError: true,
    });
    const chains = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`chain-${i}`, { id: `chain-${i}`, workspaceId: 'w1', name: `C${i}`, createdAt: 1, updatedAt: i + 1, board: big(i) }]));
    storage.setItem(LEGACY_BOARDS_KEY, JSON.stringify({ state: { chains, activeChain: {} }, version: 1 }));
    storage.setItem(LEGACY_DONE_KEY, '200');
    const t0 = performance.now();
    const out = readLegacyChains(storage);
    const ms = performance.now() - t0;
    const t1 = performance.now();
    legacyFingerprint(storage);
    const fpMs = performance.now() - t1;
    console.info(`[f3-02 legacy read] ${(storage.getItem(LEGACY_BOARDS_KEY)!.length / 1048576).toFixed(1)}MB payload parsed in ${ms.toFixed(0)}ms (hand-over only); fingerprint on later starts ${fpMs.toFixed(0)}ms`);
    expect(out.chains).toHaveLength(200);
    expect(ms).toBeLessThan(1000);
  });
});
