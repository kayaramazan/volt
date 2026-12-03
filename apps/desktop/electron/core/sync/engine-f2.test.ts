// F2-01..03 desktop sync effects of team admin actions (leave / removal /
// team delete / move-to-team). Fake local DB + fake server, no Electron.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => {
  interface Ws { id: string; name: string; localOnly: boolean; remoteRevision: string; role: string; ownerTeamId: string | null; ownerUserId: string | null }
  const state = {
    wss: [] as Ws[],
    dirty: {} as Record<string, number>,
    deleted: [] as string[],
    appState: {} as Record<string, string>,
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
  const col = (wsId: string) => ({ id: `c-${wsId}`, dirty: true, parentId: null, name: 'c', description: '', sortOrder: 0, variables: '[]', auth: '{"type":"inherit"}', headers: '[]', deletedAt: null, updatedAt: 1, remoteRevision: '5' });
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
    listWorkspaces: () => s.wss.map((w) => ({ ...w, dirty: (s.dirty[w.id] ?? 0) > 0 })),
    listDirtyRows: (id: string) => ({ collections: Array.from({ length: s.dirty[id] ?? 0 }, () => col(id)), requests: [], environments: [], history: [] }),
    clearDirtyFlags: () => {},
    setWorkspaceRemoteRevision: () => {},
    setWorkspaceRole: (id: string, role: string) => { const w = s.wss.find((x) => x.id === id); if (w) w.role = role; },
    discardLocalChanges: () => 0,
    applyPulledChange: () => ({}),
    recordConflict: () => {},
    createWorkspace: (w: { id: string; name: string; ownerTeamId: string | null; ownerUserId: string | null }) =>
      s.wss.push({ ...w, localOnly: false, remoteRevision: '0', role: 'OWNER' }),
    countDeviceOnlyRows: (id: string) => (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly?.[id] ?? 0,
    deleteWorkspaceLocal: (id: string) => { s.deleted.push(id); s.wss = s.wss.filter((w) => w.id !== id); },
    updateWorkspaceFromRemote: (id: string, p: Record<string, unknown>) => { const w = s.wss.find((x) => x.id === id); if (w) Object.assign(w, p); },
    getState: (k: string) => s.appState[k] ?? null,
    setState: (k: string, v: string) => { s.appState[k] = v; },
  };
});

const { state } = h;
let engine: typeof import('./engine');
const KNOWN = 'sync.known_remote_workspaces.u1';
const ws = (id: string, extra: Record<string, unknown> = {}) =>
  state.wss.push({ id, name: id, localOnly: false, remoteRevision: '3', role: 'EDITOR', ownerTeamId: 't1', ownerUserId: null, ...extra });

function server(list: () => unknown) {
  const calls = { push: 0, list: 0, pull: 0 };
  state.authedFetch = async (p) => {
    if (p.startsWith('/api/workspaces')) { calls.list += 1; return Response.json(list()); }
    if (p.startsWith('/api/sync/pull')) { calls.pull += 1; return Response.json({ currentRevision: '3', changes: [] }); }
    if (p.startsWith('/api/sync/push')) { calls.push += 1; return Response.json({ error: { code: 'WORKSPACE_NOT_FOUND' } }, { status: 404 }); }
    return Response.json({});
  };
  return calls;
}

beforeEach(async () => {
  state.wss = []; state.dirty = {}; state.deleted = []; state.appState = {};
  vi.resetModules();
  for (const m of ['log', 'error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  engine = await import('./engine');
});
afterEach(() => { engine.stopSync(); vi.restoreAllMocks(); });

describe('F2 sync effects', () => {
  it('leave / team delete (clean): team workspaces removed locally, other workspaces kept, no push or pull for removed ones', async () => {
    ws('team-ws'); ws('mine', { ownerTeamId: null, ownerUserId: 'u1', role: 'OWNER' });
    state.appState[KNOWN] = JSON.stringify(['team-ws', 'mine']);
    const calls = server(() => ({ personal: [{ id: 'mine', name: 'mine', role: null, ownerUserId: 'u1', ownerTeamId: null }], team: [] }));
    const out = await engine.__syncTest.refreshRemoteWorkspaces();
    expect(out.removed).toEqual(['team-ws']);
    expect(state.deleted).toEqual(['team-ws']);
    expect(state.wss.map((w) => w.id)).toEqual(['mine']);
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toBe(0);
  });

  it('team delete with unsynced edits: kept as local-only copy, never pushed again (no 404/403 loop)', async () => {
    ws('team-ws'); state.dirty['team-ws'] = 2;
    state.appState[KNOWN] = JSON.stringify(['team-ws']);
    const calls = server(() => ({ personal: [], team: [] }));
    await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.deleted).toEqual([]);
    expect(state.wss[0]).toMatchObject({ localOnly: true, role: 'OWNER' });
    expect(state.wss[0]!.name).toContain('offline copy');
    const before = calls.list;
    for (let i = 0; i < 3; i++) await engine.__syncTest.runPushOnce();
    expect(calls.push).toBe(0);
    expect(calls.list).toBe(before);
  });

  it('R4: lost access with no dirty rows but device-only boards or mock lists: kept as an offline copy, not deleted', async () => {
    ws('team-ws');
    (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly = { 'team-ws': 1 };
    try {
      state.appState[KNOWN] = JSON.stringify(['team-ws']);
      server(() => ({ personal: [], team: [] }));
      await engine.__syncTest.refreshRemoteWorkspaces();
      expect(state.deleted).toEqual([]);
      expect(state.wss[0]).toMatchObject({ localOnly: true, role: 'OWNER' });
    } finally {
      delete (globalThis as { __deviceOnly?: Record<string, number> }).__deviceOnly;
    }
  });

  it('move to team: workspace and its local rows are kept (not deleted), ownership updated, stays syncable', async () => {
    ws('mine', { ownerTeamId: null, ownerUserId: 'u1', role: 'OWNER' }); state.dirty['mine'] = 1;
    state.appState[KNOWN] = JSON.stringify(['mine']);
    const calls = server(() => ({ personal: [], team: [{ id: 'mine', name: 'mine', role: 'EDITOR', ownerUserId: null, ownerTeamId: 't1' }] }));
    const out = await engine.__syncTest.refreshRemoteWorkspaces();
    expect(out.removed).toEqual([]);
    expect(state.deleted).toEqual([]);
    expect(state.wss[0]).toMatchObject({ ownerTeamId: 't1', ownerUserId: null, localOnly: false });
    expect(JSON.parse(state.appState[KNOWN]!)).toEqual(['mine']);
    state.authedFetch = async (p) => { if (p.startsWith('/api/sync/push')) { calls.push += 1; return Response.json({ newRevision: '4', applied: [] }); } return Response.json({ personal: [], team: [] }); };
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toBe(1);
  });

  it('after ownership transfer the old owner gets role EDITOR from the refresh', async () => {
    ws('team-ws', { role: 'OWNER' });
    state.appState[KNOWN] = JSON.stringify(['team-ws']);
    server(() => ({ personal: [], team: [{ id: 'team-ws', name: 'team-ws', role: 'EDITOR', ownerUserId: null, ownerTeamId: 't1' }] }));
    await engine.__syncTest.refreshRemoteWorkspaces();
    expect(state.wss[0]!.role).toBe('EDITOR');
  });

  it('removal by another admin while offline: push returns 404 -> error is parked by pushRetry backoff, not hammered every tick', async () => {
    ws('team-ws'); state.dirty['team-ws'] = 1;
    const calls = server(() => ({ personal: [], team: [] }));
    await engine.__syncTest.runPushOnce();
    await engine.__syncTest.runPushOnce();
    await engine.__syncTest.runPushOnce();
    expect(calls.push).toBeLessThanOrEqual(1);
  });

  it('push 404 WORKSPACE_NOT_FOUND triggers exactly one workspace refresh; the workspace is dropped, no loop', async () => {
    ws('team-ws'); state.dirty['team-ws'] = 1;
    state.appState[KNOWN] = JSON.stringify(['team-ws']);
    const calls = server(() => ({ personal: [], team: [] }));
    await engine.__syncTest.runPushOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.list).toBe(1);
    expect(state.wss.length === 0 || state.wss[0]!.localOnly).toBe(true);
    await engine.__syncTest.runPushOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.list).toBe(1);
  });

  it('access-lost refresh keeps the error state while another workspace still has a push error', async () => {
    ws('team-ws'); state.dirty['team-ws'] = 1;
    ws('other', { ownerTeamId: 't2' });
    state.appState[KNOWN] = JSON.stringify(['team-ws', 'other']);
    const calls = server(() => ({ personal: [], team: [{ id: 'other', name: 'other', role: 'EDITOR', ownerUserId: null, ownerTeamId: 't2' }] }));
    engine.__syncTest.pushRetry.set('other', { failures: 5, nextAttemptAt: Number.POSITIVE_INFINITY, parked: true, reason: 'other broke' });
    await engine.__syncTest.runPushOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.list).toBe(1);
    // team-ws had unsynced edits: kept as an offline copy, no longer syncing.
    expect(state.wss.find((w) => w.id === 'team-ws')).toMatchObject({ localOnly: true });
    expect(engine.__syncTest.status().state).toBe('error');
    expect(engine.__syncTest.pushRetry.has('other')).toBe(true);
  });
});
