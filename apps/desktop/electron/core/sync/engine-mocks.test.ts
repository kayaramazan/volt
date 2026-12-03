// F3-03 engine behaviour: `mocks` on the collection row in push and pull, the
// serverVersion gate, the one-off mocks merge (seed + backfill) and the ack.
// Fake local DB + fake server (the DB-level merge is in mocks-sync.test.ts).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { MOCKS_MAX_PER_COLLECTION } from '@volt/shared';

const WS = '11111111-1111-4111-8111-111111111111';
const C1 = '00000000-0000-4000-8000-0000000000a1';

const h = vi.hoisted(() => {
  const state = {
    ws: { id: '', name: 'WS', localOnly: false, dirty: true, remoteRevision: '3', role: 'OWNER' },
    collections: [] as Array<Record<string, unknown>>,
    appState: {} as Record<string, string>,
    pending: {} as Record<string, number>,
    log: [] as string[],
    pulledWith: [] as Array<{ rowId: string; pending: unknown }>,
    backfilled: [] as Array<Array<{ table: string; rowId: string }>>,
    cleared: [] as Array<{ table: string; rowId: string; mocks?: boolean }>,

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
    listWorkspaces: () => [{ ...s.ws, dirty: s.collections.some((c) => c.dirty) }],
    listDirtyRows: () => ({
      collections: s.collections.filter((c) => c.dirty).map((c) => ({ ...c })),
      requests: [],
      environments: [],
      history: [],
      docs: [],
    }),
    clearDirtyFlags: (_ws: string, applied: Array<{ table: string; rowId: string; updatedAt?: number; mocks?: boolean }>) => {
      s.cleared.push(...applied.map((a) => ({ table: a.table, rowId: a.rowId, ...(a.mocks ? { mocks: true } : {}) })));
      for (const a of applied) {
        const c = s.collections.find((x) => x.id === a.rowId);
        if (c && c.updatedAt === a.updatedAt) c.dirty = false;
        if (a.mocks) delete s.pending[a.rowId];
      }
    },
    setWorkspaceRemoteRevision: (_ws: string, rev: string) => {
      s.ws.remoteRevision = rev;
    },
    applyPulledChange: (_ws: string, c: { rowId: string }, pending: unknown) => {
      s.log.push(`apply:${c.rowId}`);
      s.pulledWith.push({ rowId: c.rowId, pending: pending ? { ...(pending as object) } : pending });
      return { conflict: null };
    },
    seedMocksPending: () => {
      s.log.push('seed');
      for (const c of s.collections) if (c.mocks !== '[]' && s.ws.role !== 'VIEWER') s.pending[c.id as string] ??= 0;
      return 0;
    },
    readMocksPending: () => ({ ...s.pending }),
    applyMocksBackfill: (_ws: string, changes: Array<{ table: string; rowId: string }>) => {
      s.log.push('backfill');
      s.backfilled.push(changes.map((c) => ({ table: c.table, rowId: c.rowId })));
      return { updated: 0, markedDirty: 0 };
    },
    recordConflict: () => {},
    setWorkspaceRole: () => {},
    discardLocalChanges: () => 0,
    createWorkspace: () => {},
    countDeviceOnlyRows: (id: string) => (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly?.[id] ?? 0,
    deleteWorkspaceLocal: () => {},
    updateWorkspaceFromRemote: () => {},
    getState: (k: string) => s.appState[k] ?? null,
    setState: (k: string, v: string) => {
      s.appState[k] = v;
    },
  };
});

const { state } = h;
let engine: typeof import('./engine');

const mock = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  pathPattern: `/${id}`,
  enabled: true,
  status: 200,
  headers: [],
  contentType: 'application/json',
  body: '{}',
  delayMs: 0,
  ...extra,
});

function collection(mocks: unknown[], extra: Record<string, unknown> = {}) {
  return {
    id: C1,
    workspaceId: WS,
    parentId: null,
    name: 'Users',
    description: '',
    sortOrder: 0,
    variables: '[]',
    auth: '{"type":"inherit"}',
    headers: '[]',
    mocks: JSON.stringify(mocks),
    dirty: true,
    remoteRevision: '0',
    deletedAt: null,
    createdAt: 1,
    updatedAt: 7,
    ...extra,
  };
}

interface Push {
  baseRevision: string;
  changes: Array<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }>;
}

/** Fake backend. `syncVersion` undefined = an old backend (field absent). */
function server(
  opts: { syncVersion?: number; changes?: unknown[]; backfill?: unknown[]; conflictOnce?: boolean; failBackfill?: boolean } = {},
) {
  const calls = { pulls: [] as URL[], pushes: [] as Push[], bodies: [] as string[] };
  let rev = 3;
  let conflict = !!opts.conflictOnce;
  state.authedFetch = async (p, init) => {
    if (p.startsWith('/api/sync/pull')) {
      const url = new URL(p, 'http://x');
      calls.pulls.push(url);
      const isBackfill = url.searchParams.get('since') === '0';
      if (isBackfill && opts.failBackfill) return new Response('nope', { status: 500 });
      const body: Record<string, unknown> = {
        currentRevision: String(rev),
        changes: isBackfill ? (opts.backfill ?? []) : (opts.changes ?? []),
      };
      if (opts.syncVersion !== undefined) body.syncVersion = opts.syncVersion;
      return Response.json(body);
    }
    const raw = String(init?.body);
    calls.bodies.push(raw);
    const parsed = JSON.parse(raw) as Push;
    calls.pushes.push(parsed);
    if (conflict) {
      conflict = false;
      rev += 1; // a teammate pushed first
      return Response.json({ error: { code: 'REVISION_CONFLICT' } }, { status: 409 });
    }
    const applied = parsed.changes.map((c) => ({ table: c.table, rowId: c.rowId, revision: String(++rev) }));
    return Response.json({ newRevision: String(rev), applied });
  };
  return calls;
}

const collData = (calls: { pushes: Push[] }, i = 0) =>
  calls.pushes[i]!.changes.find((c) => c.table === 'collection')!.data!;

beforeEach(async () => {
  state.ws = { id: WS, name: 'WS', localOnly: false, dirty: true, remoteRevision: '3', role: 'OWNER' };
  state.collections = [];
  state.appState = {};
  state.pending = {};
  state.log = [];
  state.pulledWith = [];
  state.backfilled = [];
  state.cleared = [];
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

describe('serverVersion gate for mocks', () => {
  it('an old backend (no syncVersion) gets no mocks in the push and no mocks merge', async () => {
    state.collections = [collection([mock('m1')])];
    const calls = server();
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(state.log).toEqual([]); // no seed, no backfill
    expect(collData(calls)).not.toHaveProperty('mocks');
    expect(collData(calls).name).toBe('Users'); // the other fields still sync
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1 }]); // ack without mocks
  });

  it('version 3: the first pull seeds before applying, merges once (collection added to the backfill), then pushes carry mocks', async () => {
    state.collections = [collection([mock('m1')], { dirty: false })];
    const other = '00000000-0000-4000-8000-0000000000b2';
    const calls = server({
      syncVersion: 3,
      changes: [{ op: 'upsert', table: 'collection', rowId: C1, revision: '3', data: { id: C1, mocks: [mock('t1')] } }],
      backfill: [
        { op: 'upsert', table: 'collection', rowId: other, revision: '1', data: { id: other, mocks: [] } },
        { op: 'upsert', table: 'globals', rowId: WS, revision: '2', data: { id: WS, variables: [] } },
      ],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.log).toEqual(['seed', `apply:${C1}`, `apply:${WS}`, 'backfill']);
    // The regular pull's collection change is applied with the pending merge.
    expect(state.pulledWith[0]).toEqual({ rowId: C1, pending: { [C1]: 0 } });
    expect(calls.pulls[1]!.searchParams.get('tables')).toBe('globals,chain_board,collection');
    // Only collection rows go to the mocks merge; registry rows take the usual path.
    expect(state.backfilled).toEqual([[{ table: 'collection', rowId: other }]]);
    expect(JSON.parse(state.appState[`sync.backfill.${WS}`]!)).toEqual(['globals', 'chain_board', 'mocks']);

    // Second run changes nothing: no seed, no backfill request.
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.log.filter((l) => l === 'seed' || l === 'backfill')).toEqual(['seed', 'backfill']);
    expect(calls.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(1);

    state.collections[0]!.dirty = true;
    await engine.__syncTest.pushWorkspace(WS);
    expect(collData(calls).mocks).toEqual([mock('m1')]);
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1, mocks: true }]);
    expect(state.pending).toEqual({}); // acked -> left pending
  });

  it('R1: right after a start (push tick before the first pull) a mock edit goes out with its mocks: the merge entry and the version are persisted', async () => {
    state.appState[`sync.backfill.${WS}`] = JSON.stringify(['globals', 'chain_board', 'mocks']);
    state.appState['sync.serverVersion'] = '3';
    vi.resetModules();
    engine = await import('./engine');
    state.collections = [collection([mock('edited')])];
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS); // no pull has run in this process
    expect(collData(calls).mocks).toEqual([mock('edited')]);
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1, mocks: true }]);
  });

  it('version 3 but the merge has not run yet (backfill failed): mocks stay out of the push, the id stays pending', async () => {
    state.collections = [collection([mock('m1')])];
    const calls = server({ syncVersion: 3, failBackfill: true });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.appState[`sync.backfill.${WS}`]).toBeUndefined();
    await engine.__syncTest.pushWorkspace(WS);
    expect(collData(calls)).not.toHaveProperty('mocks');
    expect(state.pending).toEqual({ [C1]: 0 });
  });

  it('a viewer workspace never gets the pending map', async () => {
    state.ws.role = 'VIEWER';
    state.pending = { [C1]: 0 }; // e.g. left from before a demotion
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board","mocks"]';
    server({
      syncVersion: 3,
      changes: [{ op: 'upsert', table: 'collection', rowId: C1, revision: '4', data: { id: C1, mocks: [] } }],
    });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.pulledWith).toEqual([{ rowId: C1, pending: null }]);
  });
});

describe('push body', () => {
  beforeEach(() => {
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board","mocks"]';
  });

  it('carries every MockDefinition field, never server running state, port or autostart', async () => {
    state.appState['mock.port'] = '4321';
    state.appState['mock.autostart'] = '1';
    state.collections = [collection([mock('m1', { enabled: false, delayMs: 50 })])];
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(collData(calls).mocks).toEqual([mock('m1', { enabled: false, delayMs: 50 })]);
    const all = calls.bodies.join('\n');
    expect(all).not.toMatch(/4321|autostart|"running"|"port"|mock\.port/);
  });

  it('mocks over the caps are never queued: the row goes without them, so the batch cannot fail with a 400', async () => {
    const tooMany = Array.from({ length: MOCKS_MAX_PER_COLLECTION + 1 }, (_, i) => mock(`m${i}`));
    state.collections = [collection(tooMany)];
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(1);
    expect(collData(calls)).not.toHaveProperty('mocks');
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1 }]);
  });

  it('a soft-deleted collection is a delete without mocks', async () => {
    state.collections = [collection([mock('m1')], { deletedAt: 9 })];
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes[0]!.changes).toEqual([{ op: 'delete', table: 'collection', rowId: C1 }]);
  });

  it('409 race: the pull before the retry gets the pending map again (merge, not overwrite); the id leaves pending only on the ack', async () => {
    state.collections = [collection([mock('mine'), mock('theirs')])];
    state.pending = { [C1]: 7 }; // our merge marked it dirty at updatedAt 7
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    state.pulledWith = [];
    const calls = server({
      syncVersion: 3,
      conflictOnce: true,
      changes: [{ op: 'upsert', table: 'collection', rowId: C1, revision: '4', data: { id: C1, mocks: [mock('theirs'), mock('new')] } }],
    });
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(2);
    expect(state.pulledWith).toEqual([{ rowId: C1, pending: { [C1]: 7 } }]);
    expect(state.pending).toEqual({}); // acked by the retry
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1, mocks: true }]);
  });
});

describe('F3 functional: version changes and ordering', () => {
  it('a backend that rolls back from 3 to 1 stops getting mocks (row still syncs without them); back on 3 they go out again', async () => {
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board","mocks"]';
    state.collections = [collection([mock('m1')])];
    let calls = server({ syncVersion: 1 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(collData(calls)).not.toHaveProperty('mocks');
    expect(collData(calls).name).toBe('Users');
    expect(state.cleared).toEqual([{ table: 'collection', rowId: C1 }]); // acked without mocks: pending not cleared
    state.collections[0]!.dirty = true;
    state.cleared = [];
    calls = server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(collData(calls).mocks).toEqual([mock('m1')]);
  });

  it('the first pull that reports version 3 seeds from the CURRENT rows: mocks added while the backend was still old are included', async () => {
    state.collections = [collection([], { dirty: false })];
    server({ syncVersion: 1 });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.log).toEqual([]); // old backend: no seed
    state.collections[0]!.mocks = JSON.stringify([mock('added-late')]); // user adds mocks meanwhile
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    expect(state.log[0]).toBe('seed');
    expect(state.pending).toEqual({ [C1]: 0 });
  });

  it('a viewer workspace never pushes (no mocks, no request) and never gets a pending map', async () => {
    state.ws.role = 'VIEWER';
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board","mocks"]';
    state.collections = [collection([mock('m1')])];
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    await engine.__syncTest.pushWorkspace(WS);
    expect(calls.pushes).toHaveLength(0);
    expect(state.log).not.toContain('seed');
  });

  it('the push body never carries anything outside the collection fields: no mock running state under any key', async () => {
    state.appState[`sync.backfill.${WS}`] = '["globals","chain_board","mocks"]';
    state.appState['mock.port'] = '4321';
    state.appState['mock.autostart'] = '1';
    state.appState['mock.running'] = '1';
    state.collections = [collection([mock('m1')])];
    server({ syncVersion: 3 });
    await engine.__syncTest.pullWorkspace(WS);
    const calls = server({ syncVersion: 3 });
    await engine.__syncTest.pushWorkspace(WS);
    const body = JSON.parse(calls.bodies[0]!) as { changes: Array<{ data: Record<string, unknown> }> };
    expect(Object.keys(body.changes[0]!.data).sort()).toEqual(['auth', 'description', 'headers', 'id', 'mocks', 'name', 'parentId', 'sortOrder', 'variables']);
    for (const m of (body.changes[0]!.data.mocks as Array<Record<string, unknown>>)) {
      expect(Object.keys(m).sort()).toEqual(['body', 'contentType', 'delayMs', 'enabled', 'headers', 'id', 'method', 'name', 'pathPattern', 'status']);
    }
  });
});

