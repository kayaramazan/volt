// Engine-level tests for the chunked push (P-01) with a fake local DB and a
// fake server behind authedFetch. No Electron, no SQLite, no network.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => {
  interface Row {
    id: string;
    dirty: boolean;
    [k: string]: unknown;
  }
  const state = {
    ws: { id: 'ws-1', name: 'WS', localOnly: false, dirty: true, remoteRevision: '0' },
    collections: [] as Row[],
    requests: [] as Row[],
    clearCalls: [] as string[][],
    authedFetch: (async () => new Response('{}')) as (p: string, init?: RequestInit) => Promise<Response>,
    snapshots: 0,
    token: 'tok' as string | null,
  };
  return { state };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../widget/bridge', () => ({
  scheduleSnapshot: () => {
    h.state.snapshots += 1;
  },
}));
vi.mock('../auth/manager', () => ({
  authedFetch: (p: string, init?: RequestInit) => h.state.authedFetch(p, init),
  currentSessionToken: () => h.state.token,
  currentUser: () => ({ id: 'u1' }),
  getApiBase: () => 'http://127.0.0.1:1',
}));
vi.mock('../db/queries', () => {
  const s = h.state;
  // Copies, like SQLite: a later edit must not mutate the run's snapshot.
  const dirtyOf = <T extends { dirty: boolean }>(rows: T[]) => rows.filter((r) => r.dirty).map((r) => ({ ...r }));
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
    listWorkspaces: () => [{ ...s.ws, dirty: s.collections.some((r) => r.dirty) || s.requests.some((r) => r.dirty) }],
    listDirtyRows: () => ({
      collections: dirtyOf(s.collections),
      requests: dirtyOf(s.requests),
      environments: [],
      history: [],
    }),
    clearDirtyFlags: (_ws: string, applied: Array<{ rowId: string; updatedAt?: number }>) => {
      s.clearCalls.push(applied.map((a) => a.rowId));
      const sent = new Map(applied.map((a) => [a.rowId, a.updatedAt]));
      // Mirrors the SQL: dirty=0 only WHERE id = ? AND updated_at = <sent>.
      for (const r of [...s.collections, ...s.requests]) {
        if (sent.has(r.id) && sent.get(r.id) === r.updatedAt) r.dirty = false;
      }
    },
    setWorkspaceRemoteRevision: (_ws: string, rev: string) => {
      s.ws.remoteRevision = rev;
    },
    applyPulledChange: () => ({}),
    recordConflict: () => {},
    createWorkspace: () => {},
    countDeviceOnlyRows: (id: string) => (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly?.[id] ?? 0,
    deleteWorkspaceLocal: () => {},
    updateWorkspaceFromRemote: () => {},
    getState: () => null,
    setState: () => {},
  };
});

const { state } = h;
type Engine = typeof import('./engine');
let engine: Engine;

function request(i: number, extra: Record<string, unknown> = {}) {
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
    ...extra,
  };
}
function collection(id: string, parentId: string | null) {
  return { id, dirty: true, parentId, name: id, description: '', sortOrder: 0, variables: '[]', auth: '{"type":"inherit"}', headers: '[]', deletedAt: null, updatedAt: 1 };
}

interface PushCall {
  baseRevision: string;
  changes: Array<{ table: string; rowId: string }>;
  bytes: number;
}

/** Fake server: tracks its own revision; `respond` may override a push. */
function fakeServer(respond?: (n: number, call: PushCall) => Response | Promise<Response | undefined> | undefined) {
  const pushes: PushCall[] = [];
  const pulls: string[] = [];
  let serverRev = 0;
  state.authedFetch = async (p, init) => {
    if (p.startsWith('/api/sync/pull')) {
      pulls.push(new URL(p, 'http://x').searchParams.get('since')!);
      return Response.json({ currentRevision: String(serverRev), changes: [] });
    }
    const body = String(init?.body);
    const parsed = JSON.parse(body) as PushCall;
    const call = { ...parsed, bytes: Buffer.byteLength(body) };
    pushes.push(call);
    const override = await respond?.(pushes.length, call);
    if (override) return override;
    if (call.baseRevision !== String(serverRev)) return Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
    const applied = call.changes.map((c) => ({ table: c.table, rowId: c.rowId, revision: String(++serverRev) }));
    return Response.json({ newRevision: String(serverRev), applied });
  };
  return {
    pushes,
    pulls,
    bump: (n = 1) => {
      serverRev += n;
    },
  };
}

beforeEach(async () => {
  state.ws = { id: 'ws-1', name: 'WS', localOnly: false, dirty: true, remoteRevision: '0' };
  state.collections = [];
  state.requests = [];
  state.clearCalls = [];
  state.snapshots = 0;
  state.token = 'tok';
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  engine = await import('./engine');
});
afterEach(() => {
  engine.stopSync();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('chunked push', () => {
  it('pushes 450 requests in 200-change chunks, parents first, each based on the previous revision', async () => {
    state.collections = [collection('c-child', 'c-root'), collection('c-root', null)];
    state.requests = Array.from({ length: 450 }, (_, i) => request(i));
    const srv = fakeServer();

    await engine.__syncTest.pushWorkspace('ws-1');

    expect(srv.pushes.map((p) => p.changes.length)).toEqual([200, 200, 52]);
    expect(srv.pushes.map((p) => p.baseRevision)).toEqual(['0', '200', '400']);
    expect(srv.pushes[0]!.changes.slice(0, 2).map((c) => c.rowId)).toEqual(['c-root', 'c-child']);
    for (const p of srv.pushes) expect(p.bytes).toBeLessThanOrEqual(1024 * 1024 + 200);
    expect(state.ws.remoteRevision).toBe('452');
    expect([...state.collections, ...state.requests].every((r) => !r.dirty)).toBe(true);
    // data:changed once per run (3 tables + globals + chain_board), not once per chunk
    expect(state.snapshots).toBe(5);
  });

  it('clears dirty flags per accepted chunk, so a mid-run failure keeps only the rest dirty', async () => {
    state.requests = Array.from({ length: 450 }, (_, i) => request(i));
    const srv = fakeServer((n) => (n === 2 ? new Response('{}', { status: 503 }) : undefined));

    await expect(engine.__syncTest.pushWorkspace('ws-1')).rejects.toMatchObject({ status: 503, kind: 'transient' });

    expect(state.clearCalls).toHaveLength(1);
    expect(state.clearCalls[0]).toHaveLength(200);
    expect(state.requests.filter((r) => r.dirty)).toHaveLength(250);
    expect(state.ws.remoteRevision).toBe('200');
    expect(srv.pushes).toHaveLength(2);
  });

  it('a row edited or deleted mid-run stays dirty and the next run sends the new value', async () => {
    state.requests = Array.from({ length: 450 }, (_, i) => request(i));
    const edited = state.requests[420]!; // in chunk 3
    const deleted = state.requests[430]!; // in chunk 3
    const srv = fakeServer((n) => {
      if (n === 2) {
        // Chunk 1 is acknowledged; the user edits rows of a later chunk.
        Object.assign(edited, { url: 'https://x/new', dirty: true, updatedAt: 2 });
        Object.assign(deleted, { deletedAt: 2, dirty: true, updatedAt: 2 });
      }
      return undefined;
    });

    await engine.__syncTest.pushWorkspace('ws-1');

    expect(srv.pushes).toHaveLength(3);
    expect(state.requests.filter((r) => r.dirty).map((r) => r.id)).toEqual([edited.id, deleted.id]);

    await engine.__syncTest.pushWorkspace('ws-1');

    expect(srv.pushes).toHaveLength(4);
    const next = srv.pushes[3]!.changes as unknown as Array<{ op: string; rowId: string; data?: { url: string } }>;
    expect(next.map((c) => [c.op, c.rowId])).toEqual([
      ['upsert', edited.id],
      ['delete', deleted.id],
    ]);
    expect(next[0]!.data!.url).toBe('https://x/new');
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
  });

  it('on a 409 mid-run pulls from the revision after the last accepted chunk, then continues', async () => {
    state.requests = Array.from({ length: 450 }, (_, i) => request(i));
    const srv = fakeServer((n) => {
      if (n === 2) srv.bump(5); // a teammate pushed between our chunks
      return undefined;
    });

    await engine.__syncTest.pushWorkspace('ws-1');

    expect(srv.pulls).toEqual(['200']);
    expect(srv.pushes.map((p) => [p.baseRevision, p.changes.length])).toEqual([
      ['0', 200],
      ['200', 200], // 409
      ['205', 200],
      ['405', 50],
    ]);
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
  });

  it('stops after 3 conflicts in one run without throwing', async () => {
    state.requests = [request(1)];
    const srv = fakeServer(() => Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 }));
    await engine.__syncTest.pushWorkspace('ws-1');
    expect(srv.pushes).toHaveLength(3);
    expect(srv.pulls).toHaveLength(3);
    expect(state.requests[0]!.dirty).toBe(true);
  });

  it('skips a row too large to sync, pushes the rest and names it in the error', async () => {
    state.requests = [
      request(1),
      request(2, { name: 'Huge upload', body: JSON.stringify({ raw: 'x'.repeat(2 * 1024 * 1024) }) }),
      request(3),
    ];
    const srv = fakeServer();
    await expect(engine.__syncTest.pushWorkspace('ws-1')).rejects.toMatchObject({ kind: 'permanent' });
    expect(srv.pushes.flatMap((p) => p.changes.map((c) => c.rowId))).toEqual([state.requests[0]!.id, state.requests[2]!.id]);
    expect(state.requests[1]!.dirty).toBe(true);

    await engine.__syncTest.runPushOnce();
    const st = engine.getSyncStatus();
    expect(st.state).toBe('error');
    expect(st.errorMessage).toMatch(/Request "Huge upload" too large to sync, 2\.0 MB/);
  });
});

describe('retry policy', () => {
  it('permanent 4xx parks the workspace and shows an error until the next local edit', async () => {
    vi.useFakeTimers();
    state.requests = [request(1)];
    const srv = fakeServer(() => Response.json({ error: { code: 'X', message: 'bad row' } }, { status: 422 }));

    await engine.__syncTest.runPushOnce();
    expect(engine.getSyncStatus()).toMatchObject({ state: 'error', errorMessage: 'Push failed: 422 (bad row)' });
    expect(engine.__syncTest.pushRetry.get('ws-1')).toMatchObject({ parked: true });

    await engine.__syncTest.runPushOnce();
    await engine.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(1); // no retry while parked

    engine.notifyDirty();
    expect(engine.__syncTest.pushRetry.has('ws-1')).toBe(false);
    await vi.advanceTimersByTimeAsync(800); // notifyDirty's debounced push
    expect(srv.pushes).toHaveLength(2);
  });

  it('transient 5xx backs off, honours Retry-After, and shows the error only after 3 failures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    state.requests = [request(1)];
    const srv = fakeServer(() => new Response('{}', { status: 503, headers: { 'retry-after': '30' } }));

    await engine.__syncTest.runPushOnce();
    let retry = engine.__syncTest.pushRetry.get('ws-1')!;
    expect(retry).toMatchObject({ failures: 1, parked: false });
    expect(retry.nextAttemptAt).toBe(1_000_000 + 30_000);
    expect(engine.getSyncStatus().state).not.toBe('error');

    await engine.__syncTest.runPushOnce(); // still inside the backoff window
    expect(srv.pushes).toHaveLength(1);

    vi.setSystemTime(retry.nextAttemptAt);
    await engine.__syncTest.runPushOnce();
    vi.setSystemTime(engine.__syncTest.pushRetry.get('ws-1')!.nextAttemptAt);
    await engine.__syncTest.runPushOnce();
    retry = engine.__syncTest.pushRetry.get('ws-1')!;
    expect(retry.failures).toBe(3);
    expect(srv.pushes).toHaveLength(3);
    expect(engine.getSyncStatus()).toMatchObject({ state: 'error', errorMessage: 'Push failed: 503' });
  });

  it('a success clears the backoff state', async () => {
    state.requests = [request(1)];
    let fail = true;
    fakeServer(() => (fail ? new Response('{}', { status: 500 }) : undefined));
    await engine.__syncTest.runPushOnce();
    expect(engine.__syncTest.pushRetry.has('ws-1')).toBe(true);
    fail = false;
    await engine.forceSync('ws-1');
    expect(engine.__syncTest.pushRetry.has('ws-1')).toBe(false);
    expect(state.requests[0]!.dirty).toBe(false);
  });

  it('401 stops sync instead of retrying', async () => {
    state.requests = [request(1)];
    fakeServer(() => new Response('{}', { status: 401 }));
    await engine.__syncTest.runPushOnce();
    expect(engine.getSyncStatus().state).toBe('offline');
    expect(engine.__syncTest.pushRetry.size).toBe(0);
  });
});

describe('SSE pull coalescing', () => {
  it('25 change events while the workspace is busy produce one pull', async () => {
    state.requests = [request(1)];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const srv = fakeServer(async () => {
      await gate;
      return undefined;
    });
    const evt = (rev: number) => `event: change\ndata: {"type":"change","workspaceId":"ws-1","newRevision":"${rev}"}`;

    const push = engine.__syncTest.pushWorkspace('ws-1'); // holds the workspace lock
    for (let i = 1; i <= 25; i++) engine.__syncTest.handleSseEvent('ws-1', evt(i));
    expect(engine.__syncTest.queuedPulls.has('ws-1')).toBe(true);
    release();
    await push;
    await vi.waitFor(() => expect(srv.pulls).toHaveLength(1));
    await vi.waitFor(() => expect(engine.__syncTest.queuedPulls.size).toBe(0));

    // A later event (after that pull started) queues one more pull.
    engine.__syncTest.handleSseEvent('ws-1', evt(26));
    await vi.waitFor(() => expect(srv.pulls).toHaveLength(2));
  });

  it('ignores heartbeats and malformed events', async () => {
    const srv = fakeServer();
    engine.__syncTest.handleSseEvent('ws-1', 'data: {"type":"heartbeat","ts":"x"}');
    engine.__syncTest.handleSseEvent('ws-1', 'data: {not json');
    await new Promise((r) => setTimeout(r, 10));
    expect(srv.pulls).toHaveLength(0);
  });
});

describe('tester: bounds, policy matrix, invariants', () => {
  it('mixed 900 KiB and small requests: no push exceeds 200 changes / 1 MiB of changes; all sync', async () => {
    const big = (i: number) => request(i, { body: JSON.stringify({ raw: 'x'.repeat(900 * 1024) }) });
    state.requests = [];
    for (let i = 0; i < 60; i++) state.requests.push(i % 7 === 0 ? big(i) : request(i));
    const srv = fakeServer();
    await engine.__syncTest.pushWorkspace('ws-1');
    expect(srv.pushes.length).toBeGreaterThan(1);
    for (const p of srv.pushes) {
      expect(p.changes.length).toBeLessThanOrEqual(200);
      // 1 MiB of changes + commas + envelope (< 300 bytes)
      expect(p.bytes).toBeLessThanOrEqual(1024 * 1024 + 300);
    }
    expect(srv.pushes.reduce((n, p) => n + p.changes.length, 0)).toBe(60);
    expect(state.requests.every((r) => !r.dirty)).toBe(true);
  });

  it('strict: no body exceeds 1 MiB (1048576 bytes) even with many mid-size rows', async () => {
    state.requests = Array.from({ length: 40 }, (_, i) => request(i, { body: JSON.stringify({ raw: 'x'.repeat(100 * 1024 - 10) }) }));
    const srv = fakeServer();
    await engine.__syncTest.pushWorkspace('ws-1');
    for (const p of srv.pushes) expect(p.bytes).toBeLessThanOrEqual(1024 * 1024);
  });

  for (const status of [400, 403, 404, 413, 422]) {
    it(`permanent ${status} parks the workspace, error visible, no retry until edit/forceSync`, async () => {
      state.requests = [request(1)];
      const srv = fakeServer(() => Response.json({ error: { message: 'm' } }, { status }));
      await engine.__syncTest.runPushOnce();
      expect(engine.__syncTest.pushRetry.get('ws-1')).toMatchObject({ parked: true });
      expect(engine.getSyncStatus().state).toBe('error');
      await engine.__syncTest.runPushOnce();
      expect(srv.pushes).toHaveLength(1);
      await engine.forceSync('ws-1').catch(() => {});
      expect(srv.pushes.length).toBeGreaterThan(1); // forceSync retries
    });
  }

  it('429 is transient with Retry-After; timeout (abort) is transient and not parked', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    state.requests = [request(1)];
    fakeServer(() => new Response('{}', { status: 429, headers: { 'retry-after': '120' } }));
    await engine.__syncTest.runPushOnce();
    expect(engine.__syncTest.pushRetry.get('ws-1')).toMatchObject({ parked: false, nextAttemptAt: 5_000_000 + 120_000 });

    engine.__syncTest.pushRetry.clear();
    state.authedFetch = async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    await engine.__syncTest.runPushOnce();
    const st = engine.__syncTest.pushRetry.get('ws-1')!;
    expect(st.parked).toBe(false);
    expect(st.failures).toBe(1);
    expect(st.nextAttemptAt - 5_000_000).toBeGreaterThanOrEqual(4_000);
    expect(st.nextAttemptAt - 5_000_000).toBeLessThanOrEqual(6_000);
  });

  it('retry state is cleared on stopSync (logout); pushes do nothing when signed out', async () => {
    state.requests = [request(1)];
    fakeServer(() => new Response('{}', { status: 500 }));
    await engine.__syncTest.runPushOnce();
    expect(engine.__syncTest.pushRetry.size).toBe(1);
    engine.stopSync();
    expect(engine.__syncTest.pushRetry.size).toBe(0);
    expect(engine.__syncTest.queuedPulls.size).toBe(0);
  });

  it('history rows are never pushed', async () => {
    state.requests = [request(1)];
    const srv = fakeServer();
    await engine.__syncTest.pushWorkspace('ws-1');
    for (const p of srv.pushes) for (const c of p.changes) expect(c.table).not.toBe('history');
  });

  it('two concurrent pushWorkspace calls for one workspace share one run (serialized)', async () => {
    state.requests = Array.from({ length: 5 }, (_, i) => request(i));
    const srv = fakeServer();
    await Promise.all([engine.__syncTest.pushWorkspace('ws-1'), engine.__syncTest.pushWorkspace('ws-1')]);
    expect(srv.pushes).toHaveLength(1);
  });

  it('a pull queued behind a running push does not start until the push ends', async () => {
    state.requests = [request(1)];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const srv = fakeServer(async () => {
      await gate;
      return undefined;
    });
    const push = engine.__syncTest.pushWorkspace('ws-1');
    engine.__syncTest.handleSseEvent('ws-1', 'data: {"type":"change","workspaceId":"ws-1","newRevision":"9"}');
    await new Promise((r) => setTimeout(r, 20));
    expect(srv.pulls).toHaveLength(0);
    release();
    await push;
    await vi.waitFor(() => expect(srv.pulls).toHaveLength(1));
  });

  it('mid-run 409 with oversize row: rest syncs, error names the row, row stays dirty', async () => {
    state.requests = [request(1), request(2, { name: 'Big', body: JSON.stringify({ r: 'x'.repeat(2 * 1024 * 1024) }) }), request(3)];
    const srv = fakeServer((n) => {
      if (n === 1) srv.bump(2);
      return undefined;
    });
    await expect(engine.__syncTest.pushWorkspace('ws-1')).rejects.toThrow(/Request "Big" too large/);
    expect(state.requests.map((r) => r.dirty)).toEqual([false, true, false]);
  });
});

describe('session guards', () => {
  it('runPushOnce does nothing without a session', async () => {
    state.requests = [request(1)];
    state.token = null;
    const spy = vi.fn(async () => new Response('{}'));
    state.authedFetch = spy;
    await engine.__syncTest.runPushOnce();
    expect(spy).not.toHaveBeenCalled();
    expect(state.requests[0]!.dirty).toBe(true);
  });

  it('forceSync rejects with a session error and neither pushes nor pulls', async () => {
    state.token = null;
    const spy = vi.fn(async () => new Response('{}'));
    state.authedFetch = spy;
    await expect(engine.forceSync()).rejects.toThrow(/Not logged in/);
    await expect(engine.forceSync('ws-1')).rejects.toThrow(/Not logged in/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('F1-04 secrets in push', () => {
  it('never sends a secret value or a local value, even for a row written before the local table', async () => {
    state.collections = [
      {
        ...collection('c-root', null),
        variables: JSON.stringify([
          { key: 'token', value: 'legacy-plaintext', secret: true },
          { key: 'host', value: 'shared.test', localValue: 'mine.test' },
        ]),
      },
    ];
    const bodies: string[] = [];
    fakeServer((_n, call) => {
      bodies.push(JSON.stringify(call));
      return undefined;
    });

    await engine.__syncTest.pushWorkspace('ws-1');

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain('legacy-plaintext');
    expect(bodies[0]).not.toContain('mine.test');
    expect(bodies[0]).not.toContain('localValue');
    const data = (JSON.parse(bodies[0]!) as { changes: Array<{ data: { variables: unknown[] } }> }).changes[0]!.data;
    expect(data.variables).toEqual([
      { key: 'token', value: '', secret: true },
      { key: 'host', value: 'shared.test' },
    ]);
  });
});
