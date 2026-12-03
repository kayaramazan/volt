// F1-02 engine behaviour for viewer workspaces: push skipped, 403 -> one
// workspace-list refresh, "Discard local changes" re-pulls under the lock.
// Fake local DB and fake server, as in engine.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WS = '33333333-3333-4333-8333-333333333333';

const h = vi.hoisted(() => {
  const state = {
    ws: { id: '', name: 'Team WS', localOnly: false, dirty: true, remoteRevision: '4', role: 'EDITOR', ownerTeamId: 't1', ownerUserId: null as string | null },
    dirtyRequests: 1,
    calls: [] as string[],
    roleWrites: [] as string[],
    remoteRole: 'VIEWER' as string | undefined,
    pushStatus: 403,
  };
  return { state };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../widget/bridge', () => ({ scheduleSnapshot: () => {} }));
vi.mock('../auth/manager', () => {
  const s = h.state;
  return {
    currentSessionToken: () => 'tok',
    currentUser: () => ({ id: 'u1' }),
    getApiBase: () => 'http://127.0.0.1:1',
    authedFetch: async (p: string) => {
      s.calls.push(p.split('?')[0] === '/api/sync/pull' ? `pull since=${new URL(p, 'http://x').searchParams.get('since')}` : p);
      if (p === '/api/workspaces') {
        const item: Record<string, unknown> = { id: s.ws.id, name: s.ws.name, ownerUserId: null, ownerTeamId: 't1' };
        if (s.remoteRole !== undefined) item.role = s.remoteRole;
        return Response.json({ personal: [], team: [item] });
      }
      if (p.startsWith('/api/sync/pull')) return Response.json({ currentRevision: '4', changes: [] });
      if (s.pushStatus === 403) {
        return Response.json({ error: { code: 'TEAM_VIEWER_READ_ONLY', message: 'Viewers cannot modify team data.' } }, { status: 403 });
      }
      return Response.json({ newRevision: '5', applied: [] });
    },
  };
});
vi.mock('../db/queries', () => {
  const s = h.state;
  const dirtyRows = () => ({
    collections: [],
    requests: Array.from({ length: s.dirtyRequests }, (_, i) => ({
      id: `00000000-0000-4000-8000-00000000000${i}`,
      dirty: true,
      collectionId: null,
      name: 'R',
      method: 'GET',
      url: 'https://x',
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
      sortOrder: 0,
      deletedAt: null,
      updatedAt: 1,
    })),
    environments: [],
    history: [],
  });
  return {
    // F8 plan bookkeeping (no-ops here; engine-plan tests cover it on the real stack).
    ackRefusedMocksFor: () => {},
    applyPushRefusals: () => 0,
    listPlanRefusals: () => [],
    readAccountFor: () => null,
    refusedMocksCapsFor: () => ({}),
    setWorkspacePlanReadOnly: () => {},
    unparkRefusedRequests: () => 0,
    countUnpushedRows: () => {
      const d = dirtyRows() as { collections: unknown[]; requests: unknown[]; environments: unknown[]; docs?: unknown[] };
      return d.collections.length + d.requests.length + d.environments.length + (d.docs?.length ?? 0);
    },
    writeAccountFor: () => false,
    listWorkspaces: () => [{ ...s.ws, dirty: s.dirtyRequests > 0 }],
    listDirtyRows: dirtyRows,
    setWorkspaceRole: (_id: string, role: string) => {
      s.roleWrites.push(role);
      s.ws.role = role;
    },
    discardLocalChanges: () => {
      s.calls.push('discard');
      const n = s.dirtyRequests;
      s.dirtyRequests = 0;
      s.ws.remoteRevision = '0';
      return n;
    },
    setWorkspaceRemoteRevision: (_ws: string, rev: string) => {
      s.ws.remoteRevision = rev;
    },
    clearDirtyFlags: () => {},
    applyPulledChange: () => ({ conflict: null }),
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
let engine: typeof import('./engine');
const flush = () => new Promise((r) => setTimeout(r, 0));
const pushCount = () => state.calls.filter((c) => c === '/api/sync/push').length;
const refreshCount = () => state.calls.filter((c) => c === '/api/workspaces').length;

beforeEach(async () => {
  state.ws = { id: WS, name: 'Team WS', localOnly: false, dirty: true, remoteRevision: '4', role: 'EDITOR', ownerTeamId: 't1', ownerUserId: null };
  state.dirtyRequests = 1;
  state.calls = [];
  state.roleWrites = [];
  state.remoteRole = 'VIEWER';
  state.pushStatus = 403;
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

describe('viewer workspaces', () => {
  it('runPushOnce and a direct push skip a workspace stored as VIEWER (no request sent)', async () => {
    state.ws.role = 'VIEWER';
    await engine.__syncTest.runPushOnce();
    await engine.__syncTest.pushWorkspace(WS);
    expect(pushCount()).toBe(0);
    // Its dirty rows are reported as "can't sync (view only)", not as pending.
    const status = engine.getSyncStatus() as { pendingChanges: number; viewOnlyPending: { count: number; workspaceIds: string[] } };
    expect(status.pendingChanges).toBe(0);
    expect(status.viewOnlyPending).toEqual({ count: 1, workspaceIds: [WS] });
  });

  it('a push 403 TEAM_VIEWER_READ_ONLY triggers exactly one workspace-list refresh, which stores the role', async () => {
    state.remoteRole = 'EDITOR'; // server list still stale: must not loop
    await expect(engine.__syncTest.pushWorkspace(WS)).rejects.toMatchObject({ status: 403, kind: 'permanent' });
    await flush();
    await expect(engine.__syncTest.pushWorkspace(WS)).rejects.toMatchObject({ status: 403 });
    await flush();
    expect(pushCount()).toBe(2);
    expect(refreshCount()).toBe(1);
  });

  it('after the refresh stores VIEWER, the push error is cleared and further pushes are skipped', async () => {
    await engine.__syncTest.runPushOnce(); // 403 -> parked + refresh
    await flush();
    await flush();
    expect(state.roleWrites).toEqual(['VIEWER']);
    expect(engine.__syncTest.pushRetry.has(WS)).toBe(false);
    expect(engine.__syncTest.status().state).not.toBe('error');

    engine.notifyDirty(); // must not unpark/retry a viewer workspace
    await engine.__syncTest.runPushOnce();
    expect(pushCount()).toBe(1);
  });

  it('notifyDirty does not unpark a viewer workspace', () => {
    state.ws.role = 'VIEWER';
    engine.__syncTest.pushRetry.set(WS, { failures: 1, nextAttemptAt: Number.POSITIVE_INFINITY, parked: true, reason: 'x' });
    engine.notifyDirty();
    expect(engine.__syncTest.pushRetry.get(WS)?.parked).toBe(true);
  });

  it('Discard local changes drops local edits, then pulls with since=0 under the lock', async () => {
    state.ws.role = 'VIEWER';
    const out = await engine.discardWorkspaceChanges(WS);
    expect(out).toEqual({ discarded: 1 });
    expect(state.calls).toEqual(['discard', 'pull since=0']);
    expect((engine.getSyncStatus() as { viewOnlyPending: { count: number } }).viewOnlyPending.count).toBe(0);
  });

  it('workspace refresh applies a role change and keeps the stored role when the server sends none', async () => {
    state.remoteRole = 'VIEWER';
    const first = await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.roleWrites).toEqual(['VIEWER']);
    expect(first.renamed).toEqual([WS]);

    state.remoteRole = undefined; // old backend
    const second = await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.roleWrites).toEqual(['VIEWER']);
    expect(second.renamed).toEqual([]);
    expect(state.ws.role).toBe('VIEWER');
  });
});
