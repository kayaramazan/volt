// Functional tester: F1-02 / F1-04 engine behaviour (viewer role, discard,
// secrets in every pushed table). Fake local DB + fake server, no Electron.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => {
  interface Row { id: string; dirty: boolean; [k: string]: unknown }
  interface Ws { id: string; name: string; localOnly: boolean; dirty: boolean; remoteRevision: string; role: string }
  const state = {
    wss: [] as Ws[],
    rows: {} as Record<string, { collections: Row[]; requests: Row[]; environments: Row[] }>,
    roleCalls: [] as Array<[string, string]>,
    discardCalls: [] as string[],
    appState: {} as Record<string, string>,
    authedFetch: (async () => new Response('{}')) as (p: string, init?: RequestInit) => Promise<Response>,
    token: 'tok' as string | null,
  };
  return { state };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../widget/bridge', () => ({ scheduleSnapshot: () => {} }));
vi.mock('../auth/manager', () => ({
  authedFetch: (p: string, init?: RequestInit) => h.state.authedFetch(p, init),
  currentSessionToken: () => h.state.token,
  currentUser: () => ({ id: 'u1' }),
  getApiBase: () => 'http://127.0.0.1:1',
}));
vi.mock('../db/queries', () => {
  const s = h.state;
  const dirtyOf = <T extends { dirty: boolean }>(rows: T[]) => rows.filter((r) => r.dirty).map((r) => ({ ...r }));
  const rowsOf = (id: string) => s.rows[id] ?? { collections: [], requests: [], environments: [] };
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
    listWorkspaces: () =>
      s.wss.map((w) => {
        const r = rowsOf(w.id);
        return { ...w, dirty: r.collections.some((x) => x.dirty) || r.requests.some((x) => x.dirty) || r.environments.some((x) => x.dirty) };
      }),
    listDirtyRows: (id: string) => {
      const r = rowsOf(id);
      return { collections: dirtyOf(r.collections), requests: dirtyOf(r.requests), environments: dirtyOf(r.environments), history: [] };
    },
    clearDirtyFlags: (id: string, applied: Array<{ rowId: string }>) => {
      const r = rowsOf(id);
      const ids = new Set(applied.map((a) => a.rowId));
      for (const x of [...r.collections, ...r.requests, ...r.environments]) if (ids.has(x.id)) x.dirty = false;
    },
    setWorkspaceRemoteRevision: (id: string, rev: string) => {
      const w = s.wss.find((x) => x.id === id);
      if (w) w.remoteRevision = rev;
    },
    setWorkspaceRole: (id: string, role: string) => {
      s.roleCalls.push([id, role]);
      const w = s.wss.find((x) => x.id === id);
      if (w) w.role = role;
    },
    discardLocalChanges: (id: string) => {
      s.discardCalls.push(id);
      const r = rowsOf(id);
      for (const k of ['collections', 'requests', 'environments'] as const) {
        r[k] = r[k].filter((x) => !(x.dirty && x.remoteRevision === '0'));
        for (const x of r[k]) x.dirty = false;
      }
      const w = s.wss.find((x) => x.id === id);
      if (w) w.remoteRevision = '0';
      return 1;
    },
    applyPulledChange: () => ({}),
    recordConflict: () => {},
    createWorkspace: () => {},
    countDeviceOnlyRows: (id: string) => (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly?.[id] ?? 0,
    deleteWorkspaceLocal: () => {},
    updateWorkspaceFromRemote: () => {},
    getState: (k: string) => s.appState[k] ?? null,
    setState: () => {},
  };
});

const { state } = h;
let engine: typeof import('./engine');

const col = (id: string, extra: Record<string, unknown> = {}) => ({
  id, dirty: true, parentId: null, name: id, description: '', sortOrder: 0, variables: '[]', auth: '{"type":"inherit"}', headers: '[]', deletedAt: null, updatedAt: 1, remoteRevision: '5', ...extra,
});
const env = (id: string, variables: unknown[]) => ({
  id, dirty: true, name: id, sortOrder: 0, variables: JSON.stringify(variables), deletedAt: null, updatedAt: 1, remoteRevision: '5',
});
const setup = (role: string, wsId = 'ws-1') => {
  state.wss.push({ id: wsId, name: wsId, localOnly: false, dirty: true, remoteRevision: '3', role });
  state.rows[wsId] = { collections: [col(`c-${wsId}`)], requests: [], environments: [] };
};

function server(opts: { pushStatus?: number; pushCode?: string; list?: () => unknown } = {}) {
  const calls = { push: [] as string[], list: 0, pull: [] as string[] };
  state.authedFetch = async (p, init) => {
    if (p.startsWith('/api/workspaces')) {
      calls.list += 1;
      return Response.json(opts.list ? opts.list() : { personal: [], team: [] });
    }
    // F5: the first workspace list starts one unread-count fetch; an old backend answers 404.
    if (p.startsWith('/api/notifications')) return new Response(null, { status: 404 });
    if (p.startsWith('/api/sync/pull')) {
      calls.pull.push(new URL(p, 'http://x').searchParams.get('since')!);
      return Response.json({ currentRevision: '3', changes: [] });
    }
    calls.push.push(String(init?.body));
    if (opts.pushStatus && String(init?.body).includes('c-ws-1')) return Response.json({ error: { code: opts.pushCode } }, { status: opts.pushStatus });
    return Response.json({ newRevision: '4', applied: [] });
  };
  return calls;
}

beforeEach(async () => {
  state.wss = [];
  state.rows = {};
  state.roleCalls = [];
  state.discardCalls = [];
  state.appState = {};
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
});

describe('F1-02 engine', () => {
  it('a stored VIEWER role: runPushOnce sends nothing (no request at all)', async () => {
    setup('VIEWER');
    const calls = server();
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toHaveLength(0);
    expect(calls.list).toBe(0);
  });

  it('personal workspace (role null) and an old backend (no role field) stay editable and keep pushing', async () => {
    setup('OWNER');
    const calls = server({ list: () => ({ personal: [{ id: 'ws-1', name: 'ws-1', role: null }], team: [] }) });
    await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.roleCalls).toEqual([]);
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toHaveLength(1);

    // old backend: stored EDITOR kept when the field is absent
    state.wss[0]!.role = 'EDITOR';
    server({ list: () => ({ personal: [], team: [{ id: 'ws-1', name: 'ws-1' }] }) });
    await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.wss[0]!.role).toBe('EDITOR');
    // role:null on a previously-viewer workspace promotes (never treated as viewer)
    state.wss[0]!.role = 'VIEWER';
    server({ list: () => ({ personal: [{ id: 'ws-1', name: 'ws-1', role: null }], team: [] }) });
    await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.wss[0]!.role).toBe('OWNER');
  });

  it('stale EDITOR role -> push 403 TEAM_VIEWER_READ_ONLY: exactly one refresh, role stored, no loop on later ticks', async () => {
    setup('EDITOR');
    setup('EDITOR', 'ws-2');
    const calls = server({
      pushStatus: 403,
      pushCode: 'TEAM_VIEWER_READ_ONLY',
      list: () => ({ personal: [], team: [{ id: 'ws-1', name: 'ws-1', role: 'VIEWER' }, { id: 'ws-2', name: 'ws-2', role: 'EDITOR' }] }),
    });
    await engine.__syncTest.runPushOnce();
    await vi.waitFor(() => expect(state.wss[0]!.role).toBe('VIEWER'));
    expect(calls.list).toBe(1);
    const pushesAfterFirst = calls.push.length;
    for (let i = 0; i < 5; i++) await engine.__syncTest.runPushOnce();
    // ws-1 is a viewer now: never pushed again; ws-2 may be retried/parked but ws-1 must not
    const ws1Pushes = calls.push.filter((b) => b.includes('c-ws-1')).length;
    expect(ws1Pushes).toBe(1);
    expect(calls.list).toBe(1);
    expect(calls.push.length).toBeGreaterThanOrEqual(pushesAfterFirst);
    // other workspace's data is untouched
    expect(state.rows['ws-2']!.collections[0]!.dirty).toBe(true);
  });

  it('discardWorkspaceChanges: discards only that workspace, then pulls since=0 under the lock; other workspace keeps dirty rows', async () => {
    setup('VIEWER');
    setup('EDITOR', 'ws-2');
    const calls = server();
    const r = await engine.discardWorkspaceChanges('ws-1');
    expect(r.discarded).toBe(1);
    expect(state.discardCalls).toEqual(['ws-1']);
    expect(calls.pull).toEqual(['0']);
    expect(state.rows['ws-2']!.collections[0]!.dirty).toBe(true);
    expect(state.rows['ws-1']!.collections[0]!.dirty).toBe(false);
  });

  it('discard without a session does not throw and does not pull', async () => {
    setup('VIEWER');
    state.token = null;
    const calls = server();
    await expect(engine.discardWorkspaceChanges('ws-1')).resolves.toEqual({ discarded: 1 });
    expect(calls.pull).toHaveLength(0);
  });

  it('notifyDirty does not unpark a viewer workspace', async () => {
    setup('VIEWER');
    const calls = server();
    engine.__syncTest.pushRetry.set('ws-1', { parked: true, failures: 1, nextAttemptAt: 0 } as never);
    engine.notifyDirty();
    expect(engine.__syncTest.pushRetry.get('ws-1')?.parked).toBe(true);
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toHaveLength(0);
  });
});

describe('F1-04 secrets never leave in a push (all synced tables)', () => {
  it('environment: secret value blanked, localValue dropped, plaintext legacy value absent', async () => {
    state.wss.push({ id: 'ws-1', name: 'w', localOnly: false, dirty: true, remoteRevision: '3', role: 'OWNER' });
    state.rows['ws-1'] = {
      collections: [col('c1', { variables: JSON.stringify([{ key: 'k', value: 'COLSECRET', secret: true }]) })],
      requests: [],
      environments: [
        env('e1', [
          { key: 'token', value: 'ENVSECRET', secret: true, localValue: 'LOCALSECRET' },
          { key: 'host', value: 'shared', localValue: 'LOCALHOST' },
        ]),
      ],
    };
    const calls = server();
    await engine.__syncTest.pushWorkspace('ws-1');
    const body = calls.push.join('\n');
    expect(body).not.toMatch(/ENVSECRET|COLSECRET|LOCALSECRET|LOCALHOST|localValue/);
    expect(body).toContain('"key":"token"');
    expect(body).toContain('"value":"shared"');
  });
});

describe('F1-02 repeated downgrade in one session', () => {
  it('EDITOR->VIEWER->EDITOR->VIEWER: the second 403 should refresh the role again', async () => {
    setup('EDITOR');
    let serverRole = 'VIEWER';
    const calls = server({
      pushStatus: 403,
      pushCode: 'TEAM_VIEWER_READ_ONLY',
      list: () => ({ personal: [], team: [{ id: 'ws-1', name: 'ws-1', role: serverRole }] }),
    });
    await engine.__syncTest.runPushOnce();
    await vi.waitFor(() => expect(state.wss[0]!.role).toBe('VIEWER'));
    serverRole = 'EDITOR';
    await engine.__syncTest.refreshRemoteWorkspaces(); // promoted
    expect(state.wss[0]!.role).toBe('EDITOR');
    const listsBefore = calls.list;
    serverRole = 'VIEWER'; // demoted again, client not yet aware
    state.rows['ws-1']!.collections[0]!.dirty = true;
    engine.__syncTest.pushRetry.clear();
    await engine.__syncTest.runPushOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.list).toBe(listsBefore + 1);
    expect(state.wss[0]!.role).toBe('VIEWER');
  });
});

describe('F1-02 lost access keeps an offline copy', () => {
  it('a viewer workspace with unpushed rows becomes a local-only OWNER copy', async () => {
    setup('VIEWER');
    state.appState['sync.known_remote_workspaces.u1'] = JSON.stringify(['ws-1']);
    server({ list: () => ({ personal: [], team: [] }) });
    const out = await engine.__syncTest.refreshRemoteWorkspaces();
    expect(out.removed).toEqual(['ws-1']);
    expect(state.wss[0]!.role).toBe('OWNER');
  });
});
