// F3-00 / F3-01 engine behaviour: registry tables in push and pull, the
// serverVersion gate and the one-off backfill. Fake local DB + fake server,
// real registry descriptors. No Electron.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { chainBoardDescriptor, globalsDescriptor, type LocalSyncRow } from './registry';

const WS = '11111111-1111-4111-8111-111111111111';

const h = vi.hoisted(() => {
  const state = {
    ws: { id: '', name: 'WS', localOnly: false, dirty: true, remoteRevision: '3', role: 'OWNER' },
    globals: null as null | Record<string, unknown>,
    chains: [] as Array<Record<string, unknown>>,
    requests: [] as Array<Record<string, unknown>>,
    appState: {} as Record<string, string>,
    applied: [] as Array<{ table: string; rowId: string; op: string }>,
    conflicts: [] as Array<{ table: string; rowId: string; previousState: object }>,
    cleared: [] as Array<{ table: string; rowId: string; updatedAt?: number }>,
    conflictOn: null as string | null,
    authedFetch: (async () => new Response('{}')) as (p: string, init?: RequestInit) => Promise<Response>,
  };
  return { state };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../widget/bridge', () => ({ scheduleSnapshot: () => {} }));
vi.mock('../auth/manager', () => ({
  authedFetch: (p: string, init?: RequestInit) => h.state.authedFetch(p, init),
  currentSessionToken: () => 'tok',
  currentUser: () => ({ id: 'u1' }),
  getApiBase: () => 'http://127.0.0.1:1',
}));
vi.mock('../db/queries', () => {
  const s = h.state;
  return {
    // F8 plan bookkeeping (no-ops here; engine-plan tests cover it on the real stack).
    ackRefusedMocksFor: () => {},
    applyPushRefusals: () => 0,
    listPlanRefusals: () => [],
    readAccountFor: () => null,
    refusedMocksCapsFor: () => ({}),
    setWorkspacePlanReadOnly: () => {},
    unparkRefusedRequests: () => 0,
    countUnpushedRows: () => 0,
    writeAccountFor: () => false,
    listWorkspaces: () => [{ ...s.ws, dirty: !!s.globals?.dirty || s.requests.some((r) => r.dirty) || s.chains.some((c) => c.dirty) }],
    listDirtyRows: () => ({
      collections: [],
      requests: s.requests.filter((r) => r.dirty).map((r) => ({ ...r })),
      environments: [],
      history: [],
      // Imported lazily: vi.mock factories are hoisted above imports.
      docs: [
        ...(s.globals?.dirty ? [{ desc: s.globals.__desc, row: { ...s.globals } }] : []),
        ...s.chains.filter((c) => c.dirty).map((c) => ({ desc: c.__desc, row: { ...c } })),
      ],
    }),
    clearDirtyFlags: (_ws: string, applied: Array<{ table: string; rowId: string; updatedAt?: number }>) => {
      s.cleared.push(...applied);
      const sentReq = new Map(applied.filter((a) => a.table === 'request').map((a) => [a.rowId, a.updatedAt]));
      for (const r of s.requests) if (sentReq.has(r.id as string) && sentReq.get(r.id as string) === r.updatedAt) r.dirty = false;
      for (const a of applied) {
        if (a.table === 'globals' && s.globals && a.updatedAt === s.globals.updated_at) s.globals.dirty = 0;
        if (a.table === 'chain_board') for (const c of s.chains) if (c.id === a.rowId && c.updated_at === a.updatedAt) c.dirty = 0;
      }
    },
    setWorkspaceRemoteRevision: (_ws: string, rev: string) => {
      s.ws.remoteRevision = rev;
    },
    applyPulledChange: (_ws: string, c: { table: string; rowId: string; op: string }) => {
      s.applied.push({ table: c.table, rowId: c.rowId, op: c.op });
      return { conflict: s.conflictOn === c.table ? { previousState: { id: c.rowId, variables: [] } } : null };
    },
    recordConflict: (c: { table: string; rowId: string; previousState: object }) => {
      s.conflicts.push({ table: c.table, rowId: c.rowId, previousState: c.previousState });
    },
    parkRefusedRow: (ws: string, table: string, rowId: string) => {
      const row = table === 'chain_board' ? s.chains.find((c) => c.id === rowId && c.workspace_id === ws && c.dirty) : undefined;
      if (!row) return false;
      row.dirty = 0;
      row.remote_revision = '0';
      return true;
    },
    setWorkspaceRole: () => {},
    discardLocalChanges: () => 0,
    createWorkspace: () => {},
    countDeviceOnlyRows: (id: string) => (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly?.[id] ?? 0,
    deleteWorkspaceLocal: () => {},
    updateWorkspaceFromRemote: () => {},
    // F3-03 mocks merge: no collections in these tests.
    seedMocksPending: () => 0,
    readMocksPending: () => ({}),
    applyMocksBackfill: () => ({ updated: 0, markedDirty: 0 }),
    getState: (k: string) => s.appState[k] ?? null,
    setState: (k: string, v: string) => {
      s.appState[k] = v;
    },
  };
});

const { state } = h;
let engine: typeof import('./engine');

function globalsRow(variables: unknown[], extra: Partial<LocalSyncRow> = {}) {
  return {
    __desc: globalsDescriptor,
    id: WS,
    workspace_id: WS,
    variables: JSON.stringify(variables),
    dirty: 1,
    remote_revision: '0',
    deleted_at: null,
    created_at: 1,
    updated_at: 7,
    ...extra,
  };
}

interface Calls {
  pulls: URL[];
  pushes: Array<{ baseRevision: string; changes: Array<{ table: string; rowId: string; data?: unknown }> }>;
  pushBodies: string[];
}

/** Fake backend. `syncVersion` undefined = an old backend (field absent). */
function server(opts: { syncVersion?: number; changes?: unknown[]; backfill?: unknown[]; currentRevision?: string } = {}) {
  const calls: Calls = { pulls: [], pushes: [], pushBodies: [] };
  let rev = 3;
  state.authedFetch = async (p, init) => {
    if (p.startsWith('/api/sync/pull')) {
      const url = new URL(p, 'http://x');
      calls.pulls.push(url);
      // Backfill = since=0 with a partial table list (discard pulls every table).
      const isBackfill =
        url.searchParams.get('since') === '0' &&
        url.searchParams.get('tables') !== 'collection,request,environment,globals,chain_board';
      const body: Record<string, unknown> = {
        currentRevision: isBackfill ? '999' : (opts.currentRevision ?? String(rev)),
        changes: isBackfill ? (opts.backfill ?? []) : (opts.changes ?? []),
      };
      if (opts.syncVersion !== undefined) body.syncVersion = opts.syncVersion;
      return Response.json(body);
    }
    const raw = String(init?.body);
    calls.pushBodies.push(raw);
    const parsed = JSON.parse(raw) as Calls['pushes'][number];
    calls.pushes.push(parsed);
    const applied = parsed.changes.map((c) => ({ table: c.table, rowId: c.rowId, revision: String(++rev) }));
    return Response.json({ newRevision: String(rev), applied });
  };
  return calls;
}

beforeEach(async () => {
  state.ws = { id: WS, name: 'WS', localOnly: false, dirty: true, remoteRevision: '3', role: 'OWNER' };
  state.globals = null;
  state.chains = [];
  state.requests = [];
  state.appState = {};
  state.applied = [];
  state.conflicts = [];
  state.cleared = [];
  state.conflictOn = null;
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  engine = await import('./engine');
});
afterEach(() => {
  engine.stopSync();
  vi.restoreAllMocks();
});

describe('serverVersion gate', () => {
  it('a pull always names the tables; an old backend (no syncVersion) gets no globals push and no backfill', async () => {
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    const calls = server();
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls).toHaveLength(1);
    expect(calls.pulls[0]!.searchParams.get('tables')).toBe('collection,request,environment,globals,chain_board');
    expect(engine.__syncTest.serverVersion()).toBe(1);

    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(0); // nothing else was dirty: no request at all
    expect(state.globals.dirty).toBe(1); // stays queued for a newer server
    expect(engine.getSyncStatus().pendingChanges).toBe(0);
  });

  it('syncVersion 2 is still too old; the last seen version survives stopSync/restart (app_state), so the first push after a start is not treated as v1 (R1)', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    expect(engine.__syncTest.serverVersion()).toBe(3);
    engine.stopSync();
    expect(state.appState['sync.serverVersion']).toBe('3');
    expect(engine.__syncTest.serverVersion()).toBe(3);
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    const calls = server({ syncVersion: 2 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(0);
  });
});

describe('start-up window: push before the first pull (R1)', () => {
  it('a fresh engine with a stored version 3 pushes dirty globals and boards at once; with none stored they stay dirty, never acked unsent', async () => {
    state.appState['sync.serverVersion'] = '3';
    vi.resetModules();
    engine = await import('./engine');
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    state.chains = [chainRow(1)];
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS); // no pull yet
    expect(calls.pushes.flatMap((p) => p.changes.map((c) => c.table))).toEqual(['globals', 'chain_board']);
    expect(state.globals.dirty).toBe(0);

    // Nothing stored (first start of this build): the rows are not sent and stay dirty.
    delete state.appState['sync.serverVersion'];
    vi.resetModules();
    engine = await import('./engine');
    state.globals = globalsRow([{ key: 'k', value: 'v2' }]);
    state.chains = [chainRow(2)];
    const calls2 = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls2.pushes).toHaveLength(0);
    expect(state.globals.dirty).toBe(1);
    expect(state.chains[0]!.dirty).toBe(1);
    expect(state.cleared.filter((c) => c.table !== 'request')).toHaveLength(2); // only the first run's two acks
  });
});

describe('first start with no stored version: boards handed over from localStorage (item 5)', () => {
  it('startSync pulls once at once, then the dirty boards are counted and pushed within the 750 ms dirty debounce, not at the 30 s pull', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    // The SSE stream never answers in this test (aborted by stopSync).
    vi.stubGlobal('fetch', (_u: string, init?: RequestInit) =>
      new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    try {
      state.chains = [chainRow(1), chainRow(2)];
      const calls = server({ syncVersion: 3 });
      engine.startSync();
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.pulls.length).toBeGreaterThanOrEqual(1);
      expect(state.appState['sync.serverVersion']).toBe('3');
      expect(engine.getSyncStatus().pendingChanges).toBe(2);
      await vi.advanceTimersByTimeAsync(800);
      expect(calls.pushes.flatMap((p) => p.changes.map((c) => c.table))).toEqual(['chain_board', 'chain_board']);
      expect(state.chains.every((c) => c.dirty === 0)).toBe(true);
      expect(engine.getSyncStatus().pendingChanges).toBe(0);
    } finally {
      engine.stopSync();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe('pull: conflicts survive a backfill failure (R2)', () => {
  it('the backfill fetch is unreachable after the regular changes moved remote_revision: the conflict is still recorded and data:changed sent', async () => {
    state.conflictOn = 'globals';
    server({
      syncVersion: 3,
      currentRevision: '9',
      changes: [{ op: 'upsert', table: 'globals', rowId: WS, revision: '9', data: { id: WS, variables: [] } }],
    });
    const inner = state.authedFetch;
    state.authedFetch = async (p, init) => {
      if (p.includes('since=0')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      return inner(p, init);
    };
    await expect(engine.__syncTest.pullWorkspace(WS)).rejects.toThrow(/fetch failed/);
    expect(state.ws.remoteRevision).toBe('9');
    expect(state.conflicts.map((c) => c.table)).toEqual(['globals']);
  });

  it('a full pull (since=0, a workspace just joined) does not fetch the backfill tables again, and marks them done (R5)', async () => {
    state.ws.remoteRevision = '0';
    const calls = server({
      syncVersion: 3,
      changes: [{ op: 'upsert', table: 'chain_board', rowId: WS, revision: '2', data: { id: WS, name: 'B', board: { nodes: [], edges: [] } } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls).toHaveLength(1);
    expect(JSON.parse(state.appState[`sync.backfill.${WS}`]!)).toEqual(['globals', 'chain_board', 'mocks']);
    expect(state.applied).toEqual([{ table: 'chain_board', rowId: WS, op: 'upsert' }]);
  });
});

describe('globals through the registry', () => {
  it('a dirty globals row is pushed (secret values never in the body) and acked', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.globals = globalsRow([
      { key: 'token', value: 'PLAINTEXT-SECRET', secret: true, localValue: 'LOCAL-SECRET' },
      { key: 'host', value: 'team.test', localValue: 'LOCAL-HOST' },
    ]);
    expect(engine.getSyncStatus().pendingChanges).toBe(1);
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
    const body = calls.pushBodies.join('\n');
    expect(body).not.toMatch(/PLAINTEXT-SECRET|LOCAL-SECRET|LOCAL-HOST|localValue/);
    expect(calls.pushes[0]!.changes).toEqual([
      {
        op: 'upsert',
        table: 'globals',
        rowId: WS,
        data: { id: WS, variables: [{ key: 'token', value: '', secret: true }, { key: 'host', value: 'team.test' }] },
      },
    ]);
    expect(state.cleared).toEqual([{ table: 'globals', rowId: WS, revision: '4', updatedAt: 7 }]);
    expect(state.globals.dirty).toBe(0);
  });

  it('a soft-deleted globals row is pushed as a delete', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.globals = globalsRow([], { deleted_at: 5 });
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes[0]!.changes).toEqual([{ op: 'delete', table: 'globals', rowId: WS }]);
  });

  it('a pulled globals row is applied; overwriting a dirty local row records a "globals" conflict', async () => {
    state.appState[`sync.backfill.${WS}`] = '["globals"]';
    state.conflictOn = 'globals';
    server({
      syncVersion: 3,
      currentRevision: '9',
      changes: [{ op: 'upsert', table: 'globals', rowId: WS, revision: '9', data: { id: WS, variables: [] } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.applied).toEqual([{ table: 'globals', rowId: WS, op: 'upsert' }]);
    expect(state.conflicts).toEqual([{ table: 'globals', rowId: WS, previousState: { id: WS, variables: [] } }]);
    expect(state.ws.remoteRevision).toBe('9');
  });
});

describe('backfill', () => {
  it('runs once per workspace on the first v3 pull, without moving remote_revision', async () => {
    const calls = server({
      syncVersion: 3,
      backfill: [{ op: 'upsert', table: 'globals', rowId: WS, revision: '2', data: { id: WS, variables: [] } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls.map((u) => [u.searchParams.get('since'), u.searchParams.get('tables')])).toEqual([
      ['3', 'collection,request,environment,globals,chain_board'],
      ['0', 'globals,chain_board,collection'],
    ]);
    expect(state.applied).toEqual([{ table: 'globals', rowId: WS, op: 'upsert' }]);
    expect(state.ws.remoteRevision).toBe('3'); // not the backfill's 999
    expect(JSON.parse(state.appState[`sync.backfill.${WS}`]!)).toEqual(['globals', 'chain_board', 'mocks']);

    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(1);
  });

  it('is per workspace, and a failed backfill is retried on the next pull', async () => {
    state.appState['sync.backfill.other-ws'] = '["globals"]';
    let fail = true;
    const calls = server({ syncVersion: 3 });
    const inner = state.authedFetch;
    state.authedFetch = async (p, init) => {
      if (fail && p.includes('since=0')) return new Response('nope', { status: 500 });
      return inner(p, init);
    };
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.appState[`sync.backfill.${WS}`]).toBeUndefined();
    fail = false;
    await engine.__syncTest.pullWorkspace(WS);
    expect(JSON.parse(state.appState[`sync.backfill.${WS}`]!)).toEqual(['globals', 'chain_board', 'mocks']);
    expect(calls.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(1); // the 500 never reached it
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-01)
// ─────────────────────────────────────────────────────────
function request(i: number) {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    dirty: true,
    collectionId: 'c-root',
    name: `R${i}`,
    method: 'GET',
    url: `https://x/${i}`,
    headers: '[]',
    queryParams: '[]',
    pathVariables: '[]',
    bodyType: 'none',
    body: '{}',
    auth: '{}',
    preRequestScript: '',
    postResponseScript: '',
    description: '',
    examples: '[]',
    sortOrder: i,
    deletedAt: null,
    updatedAt: 1,
  };
}

describe('rollback and mixed batches', () => {
  it('server stops reporting version 3: globals stay queued (no push, not counted), legacy tables still sync; back on 3 they go out', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    state.requests = [request(1)];
    expect(engine.getSyncStatus().pendingChanges).toBe(2);

    // rollback: the next pull has no syncVersion (old backend), without stopSync in between
    let calls = server();
    await engine.__syncTest.pullWorkspace(WS);
    expect(engine.__syncTest.serverVersion()).toBe(1);
    expect(engine.getSyncStatus().pendingChanges).toBe(1); // only the request is pushable
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes.map((p) => p.changes.map((c) => c.table))).toEqual([['request']]);
    expect(state.globals.dirty).toBe(1);

    // pulls keep naming the tables; backfill is not retried against the old backend
    expect(calls.pulls.every((u) => u.searchParams.get('since') !== '0')).toBe(true);

    // forward again: the queued globals row is pushed now
    calls = server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes.map((p) => p.changes.map((c) => c.table))).toEqual([['globals']]);
    expect(state.globals.dirty).toBe(0);
  });

  it('409 -> pull -> retry with a globals row in the batch: sent once per attempt, acked once, no loss', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    state.requests = [request(1), request(2)];
    const calls = server({ syncVersion: 3 });
    const inner = state.authedFetch;
    let first = true;
    state.authedFetch = async (p, init) => {
      if (!p.startsWith('/api/sync/pull') && first) {
        first = false;
        calls.pushBodies.push(String(init?.body)); // the rejected attempt
        return Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
      }
      return inner(p, init);
    };
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pulls.length).toBeGreaterThanOrEqual(1);
    const accepted = calls.pushes.flatMap((p) => p.changes.map((c) => c.table));
    expect(accepted).toEqual(['request', 'request', 'globals']);
    // the rejected attempt carried the globals row too
    expect(JSON.parse(calls.pushBodies[0]!).changes.map((c: { table: string }) => c.table)).toContain('globals');
    expect(state.globals.dirty).toBe(0);
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
    expect(state.cleared.filter((c) => c.table === 'globals')).toHaveLength(1);
  });

  it('a pulled globals row never moves remote_revision backwards or past the server revision (backfill included)', async () => {
    state.ws.remoteRevision = '3';
    server({
      syncVersion: 3,
      currentRevision: '3',
      backfill: [{ op: 'upsert', table: 'globals', rowId: WS, revision: '2', data: { id: WS, variables: [] } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.ws.remoteRevision).toBe('3');
  });
});

describe('backfill persistence', () => {
  it('the done-list survives stopSync/restart (app_state); a corrupt value just reruns it once', async () => {
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    engine.stopSync();
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(1);

    state.appState[`sync.backfill.${WS}`] = '{not json';
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(2);
    expect(JSON.parse(state.appState[`sync.backfill.${WS}`]!)).toEqual(['globals', 'chain_board', 'mocks']);
  });

  it('a backfill that finds a dirty local row records the usual conflict (previous state kept)', async () => {
    state.globals = globalsRow([{ key: 'mine', value: '1' }]);
    state.conflictOn = 'globals';
    server({
      syncVersion: 3,
      backfill: [{ op: 'upsert', table: 'globals', rowId: WS, revision: '2', data: { id: WS, variables: [] } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.conflicts.map((c) => [c.table, c.rowId])).toEqual([['globals', WS]]);
  });
});

describe('large workspace (5,000 requests + a globals row): sync engine only, fake DB', () => {
  it('chunked push keeps every body <= 1 MB, sends globals exactly once, and does not block the loop', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.globals = globalsRow([{ key: 'k', value: 'v' }]);
    state.requests = Array.from({ length: 5000 }, (_, i) => request(i));
    const calls = server({ syncVersion: 3 });

    // Longest gap between two macrotask ticks = longest time the loop was blocked.
    let maxGap = 0;
    let running = true;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
      if (running) setImmediate(tick);
    };
    setImmediate(tick);
    const rss0 = process.memoryUsage().rss;
    let peakHeap = process.memoryUsage().heapUsed;
    let peakRss = rss0;
    const sampler = setInterval(() => {
      const m = process.memoryUsage();
      peakHeap = Math.max(peakHeap, m.heapUsed);
      peakRss = Math.max(peakRss, m.rss);
    }, 2);
    const t0 = performance.now();
    await engine.__syncTest.pushWorkspace(WS);
    const wall = performance.now() - t0;
    clearInterval(sampler);
    running = false;

    const sizes = calls.pushBodies.map((b) => Buffer.byteLength(b));
    expect(calls.pushes.reduce((n, p) => n + p.changes.length, 0)).toBe(5001);
    expect(calls.pushes.flatMap((p) => p.changes).filter((c) => c.table === 'globals')).toHaveLength(1);
    for (const n of sizes) expect(n).toBeLessThanOrEqual(1024 * 1024 + 200);
    expect(state.globals.dirty).toBe(0);
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
    const maxBlockMs = maxGap;
    console.info(
      `[f3 large] pushes=${calls.pushes.length} wall=${wall.toFixed(0)}ms longestBlock=${maxBlockMs.toFixed(1)}ms ` +
        `peakHeap=${(peakHeap / 1048576).toFixed(0)}MB peakRssDelta=${((peakRss - rss0) / 1048576).toFixed(0)}MB`,
    );
    expect(maxBlockMs).toBeLessThan(1000);
  });

  it('a 5,000-change pull is applied in one pass; the globals backfill adds one extra request, once', async () => {
    const changes = Array.from({ length: 5000 }, (_, i) => ({
      op: 'upsert',
      table: 'request',
      rowId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      revision: String(i + 10),
      data: { id: String(i) },
    }));
    const calls = server({ syncVersion: 3, changes, currentRevision: '5010' });
    const t0 = performance.now();
    await engine.__syncTest.pullWorkspace(WS);
    const wall = performance.now() - t0;
    console.info(`[f3 large] pull of 5000 changes wall=${wall.toFixed(0)}ms (fake DB)`);
    expect(state.applied).toHaveLength(5000);
    expect(calls.pulls).toHaveLength(2); // regular + one backfill
    await engine.__syncTest.pullWorkspace(WS);
    expect(calls.pulls).toHaveLength(3); // no further backfill
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester additions (F3-02): chain_board through the engine
// ─────────────────────────────────────────────────────────
function chainRow(i: number, nodes = 2, extra: Record<string, unknown> = {}) {
  const board = {
    nodes: Array.from({ length: nodes }, (_, k) => ({ id: `n${k}`, requestId: `r${k}`, x: k * 350, y: 0, extracts: [] })),
    edges: [],
    stopOnFailure: true,
    failOnHttpError: true,
  };
  return {
    __desc: chainBoardDescriptor,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    workspace_id: WS,
    name: `Chain ${i}`,
    board: JSON.stringify(board),
    node_count: nodes,
    edge_count: 0,
    viewport: JSON.stringify({ x: 11, y: 22, zoom: 3 }),
    legacy_id: `chain-legacy-${i}`,
    dirty: 1,
    remote_revision: '0',
    deleted_at: null,
    created_at: 1,
    updated_at: 7,
    ...extra,
  };
}

describe('F3 functional: chain_board in the engine', () => {
  it('old backend (no syncVersion) or syncVersion 2: dirty boards stay queued, are not counted, nothing is sent; at version 3 they go out once, in wire form, and are acked', async () => {
    state.chains = [chainRow(1)];
    let calls = server(); // old backend
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(0);
    expect(state.chains[0]!.dirty).toBe(1);
    expect(engine.getSyncStatus().pendingChanges).toBe(0);
    calls = server({ syncVersion: 2 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(0);

    calls = server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    expect(engine.getSyncStatus().pendingChanges).toBe(1);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
    const body = calls.pushBodies[0]!;
    expect(body).not.toMatch(/viewport|zoom|legacy|node_count|"dirty"/); // local-only columns never leave the device
    expect(calls.pushes[0]!.changes).toEqual([
      expect.objectContaining({ op: 'upsert', table: 'chain_board', rowId: state.chains[0]!.id, data: expect.objectContaining({ name: 'Chain 1', board: expect.any(Object) }) }),
    ]);
    expect(state.chains[0]!.dirty).toBe(0);
    // Nothing dirty now: the next push sends no request at all.
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
  });

  it('a board edited again while its push is in flight stays dirty (ack is for the sent version only)', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1)];
    const calls = server({ syncVersion: 3 });
    const inner = state.authedFetch;
    state.authedFetch = async (p, init) => {
      if (!p.startsWith('/api/sync/pull')) state.chains[0]!.updated_at = 99; // user edits during the push
      return inner(p, init);
    };
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
    expect(state.chains[0]!.dirty).toBe(1);
  });

  it('a soft-deleted board is pushed as a delete without a payload', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1, 2, { deleted_at: 5 })];
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes[0]!.changes).toEqual([{ op: 'delete', table: 'chain_board', rowId: state.chains[0]!.id }]);
  });

  it('409 -> pull -> retry with boards in a mixed batch: each board sent once per attempt, acked once, no loss', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1), chainRow(2)];
    state.requests = [request(1)];
    const calls = server({ syncVersion: 3 });
    const inner = state.authedFetch;
    let first = true;
    state.authedFetch = async (p, init) => {
      if (!p.startsWith('/api/sync/pull') && first) {
        first = false;
        calls.pushBodies.push(String(init?.body));
        return Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
      }
      return inner(p, init);
    };
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pulls.length).toBeGreaterThanOrEqual(1);
    expect(calls.pushes.flatMap((p) => p.changes.map((c) => c.table))).toEqual(['request', 'chain_board', 'chain_board']);
    expect(state.chains.every((c) => !c.dirty)).toBe(true);
    expect(state.cleared.filter((c) => c.table === 'chain_board')).toHaveLength(2);
  });

  it('a pulled chain_board overwriting a dirty local board records a "chain_board" conflict; a pulled delete applies', async () => {
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board"]';
    state.conflictOn = 'chain_board';
    const id = '00000000-0000-4000-8000-0000000000c1';
    server({
      syncVersion: 3,
      currentRevision: '9',
      changes: [
        { op: 'upsert', table: 'chain_board', rowId: id, revision: '8', data: { id, name: 'T', board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } } },
        { op: 'delete', table: 'chain_board', rowId: id, revision: '9' },
      ],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.applied).toEqual([
      { table: 'chain_board', rowId: id, op: 'upsert' },
      { table: 'chain_board', rowId: id, op: 'delete' },
    ]);
    expect(state.conflicts.map((c) => c.table)).toEqual(['chain_board', 'chain_board']);
  });

  it('backfill asks for chain_board once per workspace and applies what it returns without moving remote_revision', async () => {
    const id = '00000000-0000-4000-8000-0000000000c2';
    const calls = server({
      syncVersion: 3,
      backfill: [{ op: 'upsert', table: 'chain_board', rowId: id, revision: '2', data: { id, name: 'Old', board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pullWorkspace(WS);
    const backfills = calls.pulls.filter((u) => u.searchParams.get('since') === '0');
    expect(backfills).toHaveLength(1);
    expect(backfills[0]!.searchParams.get('tables')).toBe('globals,chain_board,collection');
    expect(state.applied).toEqual([{ table: 'chain_board', rowId: id, op: 'upsert' }]);
    expect(state.ws.remoteRevision).toBe('3');
  });
});

describe('a row refused for a per-workspace cap (SYNC_ROW_LIMIT)', () => {
  /** Server with a cap: `full` board ids are refused with 400 SYNC_ROW_LIMIT (whole batch rejected). */
  function cappedServer(full: Set<string>, code = 'SYNC_ROW_LIMIT') {
    const calls = server({ syncVersion: 3 });
    const inner = state.authedFetch;
    state.authedFetch = async (p, init) => {
      if (!p.startsWith('/api/sync/pull')) {
        const body = JSON.parse(String(init?.body)) as Calls['pushes'][number];
        const refused = body.changes.find((c) => full.has(c.rowId));
        if (refused) {
          calls.pushBodies.push(String(init?.body));
          return Response.json(
            { error: { code, message: 'This workspace has the maximum of 200 chains.' }, table: refused.table, rowId: refused.rowId },
            { status: 400 },
          );
        }
      }
      return inner(p, init);
    };
    return calls;
  }

  it('mixed batch: the refused board is kept on the device, the request is resent and acked, the workspace ends synced (not parked)', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1), chainRow(2)];
    state.requests = [request(1)];
    const refused = state.chains[1]!.id as string;
    const calls = cappedServer(new Set([refused]));
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes.flatMap((p) => p.changes.map((c) => c.rowId))).toEqual([state.requests[0]!.id, state.chains[0]!.id]);
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
    expect(state.chains[0]).toMatchObject({ dirty: 0 });
    expect(state.chains[1]).toMatchObject({ dirty: 0, remote_revision: '0' }); // device-only
    expect(engine.getSyncStatus()).toMatchObject({ state: 'synced', pendingChanges: 0 });
    expect(engine.__syncTest.pushRetry.get(WS)).toBeUndefined();
    // Nothing left to send: no retry loop on the parked board.
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
  });

  it('a later save of the parked board (a slot is free now) marks it dirty and it syncs', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1)];
    const full = new Set([state.chains[0]!.id as string]);
    cappedServer(full);
    await engine.__syncTest.pushWorkspace(WS);
    expect(state.chains[0]).toMatchObject({ dirty: 0, remote_revision: '0' });
    full.clear(); // a teammate deleted a board
    state.chains[0]!.dirty = 1; // saveChainBoard's rule (covered in chain-boards.test)
    state.chains[0]!.updated_at = 20;
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes.flatMap((p) => p.changes.map((c) => c.rowId))).toEqual([state.chains[0]!.id]);
    expect(state.chains[0]!.dirty).toBe(0);
  });

  it('other 400s still surface: a plain VALIDATION_ERROR, or SYNC_ROW_LIMIT naming a row that is not dirty, parks the workspace', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.chains = [chainRow(1)];
    cappedServer(new Set([state.chains[0]!.id as string]), 'VALIDATION_ERROR');
    await expect(engine.__syncTest.pushWorkspace(WS)).rejects.toThrow(/400/);
    expect(state.chains[0]!.dirty).toBe(1);

    const calls = server({ syncVersion: 3 });
    state.authedFetch = async (p) =>
      p.startsWith('/api/sync/pull')
        ? Response.json({ currentRevision: '3', changes: [], syncVersion: 3 })
        : Response.json({ error: { code: 'SYNC_ROW_LIMIT' }, table: 'chain_board', rowId: 'not-dirty' }, { status: 400 });
    await expect(engine.__syncTest.pushWorkspace(WS)).rejects.toThrow(/400/);
    expect(state.chains[0]!.dirty).toBe(1);
    expect(calls.pushes).toHaveLength(0);
  });
});

describe('F3 functional: large workspace with chain boards (5,000 requests + 200 boards x 300 nodes), engine push', () => {
  it('chunks stay <= 1 MB, every board is sent exactly once, the loop is not blocked for long (reports peak heap and longest block)', async () => {
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.requests = Array.from({ length: 5000 }, (_, i) => request(i));
    state.chains = Array.from({ length: 200 }, (_, i) => chainRow(i + 1, 300));
    const calls = server({ syncVersion: 3 });

    let maxGap = 0;
    let running = true;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
      if (running) setImmediate(tick);
    };
    setImmediate(tick);
    const rss0 = process.memoryUsage().rss;
    const heap0 = process.memoryUsage().heapUsed;
    let peakHeap = heap0;
    let peakRss = rss0;
    const sampler = setInterval(() => {
      const m = process.memoryUsage();
      peakHeap = Math.max(peakHeap, m.heapUsed);
      peakRss = Math.max(peakRss, m.rss);
    }, 2);
    const t0 = performance.now();
    await engine.__syncTest.pushWorkspace(WS);
    const wall = performance.now() - t0;
    clearInterval(sampler);
    running = false;

    const all = calls.pushes.flatMap((p) => p.changes);
    expect(all.filter((c) => c.table === 'chain_board')).toHaveLength(200);
    expect(new Set(all.filter((c) => c.table === 'chain_board').map((c) => c.rowId)).size).toBe(200);
    expect(all).toHaveLength(5200);
    for (const b of calls.pushBodies) expect(Buffer.byteLength(b)).toBeLessThanOrEqual(1024 * 1024 + 200);
    expect(state.chains.every((c) => !c.dirty)).toBe(true);
    const mb = (n: number) => (n / 1048576).toFixed(0);
    console.info(
      `[f3-02 large push] chunks=${calls.pushes.length} wall=${wall.toFixed(0)}ms longestBlock=${maxGap.toFixed(1)}ms ` +
        `peakHeap=${mb(peakHeap)}MB (+${mb(peakHeap - heap0)}MB) peakRssDelta=${mb(peakRss - rss0)}MB`,
    );
    expect(maxGap).toBeLessThan(1000);
  });
});
