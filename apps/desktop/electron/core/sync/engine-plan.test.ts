// F8-03/F8-04 on the REAL stack (engine.ts + queries.ts + migrations on
// node:sqlite, engine-real.harness.ts): rows refused for a plan limit are kept
// on this device, plan read-only behaves like the viewer path, the `account`
// SSE event refreshes the list once, and an older server changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeServer, fs, mockDef, tmpDir } from './engine-real.harness';

const h = vi.hoisted(() => ({
  dir: '',
  user: 'u1',
  token: 'tok' as string | null,
  fetch: (async () => new Response('{}')) as (p: string, init?: RequestInit) => Promise<Response>,
  events: [] as Array<Record<string, unknown>>,
}));

vi.mock('../../../node_modules/.vite-electron-renderer/fs.mjs', () => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:fs');
  return { default: m, ...m };
});
vi.mock('../../../node_modules/.vite-electron-renderer/path.mjs', () => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:path');
  return { default: m, ...m };
});
// MCP tools (UI round 2 test) pull node:crypto through the renderer shim.
vi.mock('../../../node_modules/.vite-electron-renderer/crypto.mjs', () => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:crypto');
  return { default: m, ...m };
});
vi.mock('node:fs', () => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:fs');
  return { default: m, ...m };
});
vi.mock('node:path', () => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:path');
  return { default: m, ...m };
});
vi.mock('better-sqlite3', async () => ({ default: (await import('../testutil/better-sqlite3-shim')).default }));
vi.mock('electron', () => ({
  app: { getPath: () => h.dir },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: (_c: string, e: Record<string, unknown>) => h.events.push(e) } }] },
}));
vi.mock('../widget/bridge', () => ({ scheduleSnapshot: () => {} }));
vi.mock('../auth/manager', () => ({
  authedFetch: (p: string, init?: RequestInit) => h.fetch(p, init),
  currentSessionToken: () => h.token,
  currentUser: () => ({ id: h.user }),
  getApiBase: () => 'http://127.0.0.1:1',
}));

const WS = '11111111-1111-4111-8111-111111111111';

type Raw = { prepare(sql: string): { get(...a: unknown[]): Record<string, unknown> | undefined; run(...a: unknown[]): unknown } };
interface Dev {
  q: typeof import('../db/queries');
  eng: typeof import('./engine');
  conn: typeof import('../db/connection');
  raw: Raw;
}

async function boot(): Promise<Dev> {
  vi.resetModules();
  const q = await import('../db/queries');
  const eng = await import('./engine');
  const conn = await import('../db/connection');
  return { q, eng, conn, get raw() { return conn.getRawDb() as unknown as Raw; } };
}

type Change = { op: string; table: string; rowId: string; data?: Record<string, unknown> };

/**
 * FakeServer plus F8: a request cap and a mocks cap per push (honouring
 * `refusals`), `readOnly: 'plan'` and `account` in the list, 403
 * PLAN_READ_ONLY on push. `modern = false` behaves like a pre-F8 server.
 */
class PlanServer extends FakeServer {
  requestCap = Infinity;
  mocksCap = Infinity;
  readOnly = false;
  modern = true;
  account: Record<string, unknown> = { personal: { plan: 'FREE', state: 'active', graceUntil: null } };
  lists = 0;
  /** List requests in flight now / at most at once (single-flight check). */
  listsInFlight = 0;
  maxListsInFlight = 0;
  /** Delay before a list answers, so a test can send events mid-refresh. */
  listDelayMs = 0;
  bodies: Array<{ refusals?: boolean }> = [];
  // FakeServer's own handler (initialized before the override below).
  private base = (this as FakeServer).fetch;

  liveRequests() {
    return [...this.rows.values()].filter((r) => r.table === 'request' && r.op === 'upsert').length;
  }

  override fetch = async (p: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(p, 'http://x');
    if (url.pathname === '/api/workspaces') {
      this.lists++;
      this.listsInFlight++;
      this.maxListsInFlight = Math.max(this.maxListsInFlight, this.listsInFlight);
      try {
        if (this.listDelayMs) await new Promise((r) => setTimeout(r, this.listDelayMs));
      } finally {
        this.listsInFlight--;
      }
      const personal = this.workspaces.map((w) => ({
        ...w, ownerUserId: 'u1', ownerTeamId: null, role: null,
        ...(this.modern && this.readOnly ? { readOnly: 'plan' } : {}),
      }));
      return Response.json({ personal, team: [], ...(this.modern ? { account: this.account } : {}) });
    }
    if (url.pathname !== '/api/sync/push' || !this.modern) return this.base(p, init);
    const body = JSON.parse(String(init?.body)) as { baseRevision: string; changes: Change[]; refusals?: boolean };
    this.bodies.push(body);
    if (this.readOnly) return Response.json({ error: { code: 'PLAN_READ_ONLY', message: 'read-only' } }, { status: 403 });
    let live = this.liveRequests();
    const refused: Array<Record<string, unknown>> = [];
    const kept: Change[] = [];
    for (const c of body.changes) {
      const exists = this.get(c.table, c.rowId)?.op === 'upsert';
      if (c.table === 'request' && c.op === 'upsert' && !exists) {
        if (live >= this.requestCap) {
          refused.push({ table: 'request', rowId: c.rowId, limit: 'requestsPerWorkspace', max: this.requestCap, plan: 'FREE' });
          continue;
        }
        live++;
      }
      if (c.table === 'request' && c.op === 'delete' && exists) live--;
      if (c.table === 'collection' && Array.isArray(c.data?.mocks) && (c.data!.mocks as unknown[]).length > this.mocksCap) {
        refused.push({ table: 'collection', rowId: c.rowId, limit: 'mocksPerCollection', max: this.mocksCap, plan: 'FREE' });
        const { mocks: _m, ...rest } = c.data!;
        kept.push({ ...c, data: rest });
        continue;
      }
      kept.push(c);
    }
    if (kept.length === 0) {
      return Response.json({ newRevision: String(this.rev), applied: [], ...(body.refusals ? { refused } : {}) });
    }
    const res = await this.base(p, { ...init, body: JSON.stringify({ ...body, changes: kept }) });
    if (!res.ok) return res;
    const out = (await res.json()) as Record<string, unknown>;
    return Response.json({ ...out, ...(body.refusals ? { refused } : {}) });
  };
}

let dev: Dev;
let srv: PlanServer;
const dirs: string[] = [];

beforeEach(async () => {
  h.dir = tmpDir();
  dirs.push(h.dir);
  h.token = 'tok';
  h.events = [];
  srv = new PlanServer(3, [{ id: WS, name: 'W' }]);
  h.fetch = srv.fetch;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dev = await boot();
  dev.q.createWorkspace({ id: WS, name: 'W', localOnly: false });
  await dev.eng.__syncTest.refreshRemoteWorkspaces();
  await dev.eng.__syncTest.pullWorkspace(WS); // learn v3, finish the backfill
});
afterEach(() => {
  try {
    dev.conn.closeDb();
  } catch {
    /* already closed */
  }
  dev.eng.stopSync();
  vi.restoreAllMocks();
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const mkReq = (name: string) =>
  dev.q.createRequest({ workspaceId: WS, collectionId: null, name, method: 'GET', url: 'http://x' })!.id as string;
const reqRow = (id: string) => dev.raw.prepare('SELECT dirty, remote_revision r FROM api_requests WHERE id = ?').get(id);
const planStatus = () => dev.eng.__syncTest.syncStatus().plan!;

describe('rows refused for a plan limit stay on this device', () => {
  it('the push asks for refusals; the refused request is parked, the rest acked, the workspace synced, no retry loop', async () => {
    srv.requestCap = 2;
    const ids = ['a', 'b', 'c'].map(mkReq);
    const env = dev.q.createEnvironment({ workspaceId: WS, name: 'E' }) as { id: string };
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.bodies.at(-1)?.refusals).toBe(true);
    expect(srv.get('request', ids[0]!)).toBeTruthy();
    expect(srv.get('request', ids[1]!)).toBeTruthy();
    expect(srv.get('request', ids[2]!)).toBeUndefined();
    expect(srv.get('environment', env.id)).toBeTruthy();
    expect(reqRow(ids[2]!)).toEqual({ dirty: 0, r: '0' });
    expect(dev.eng.__syncTest.status().state).toBe('synced');
    expect(planStatus().refused).toEqual([{ workspaceId: WS, count: 1, limits: { requestsPerWorkspace: 2 } }]);
    // The workspace is clean: later ticks send nothing.
    const n = srv.pushes.length;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes.length).toBe(n);
    // A parked row counts as unpushed if access is lost (R4).
    expect(dev.q.countDeviceOnlyRows(WS)).toBe(1);
  });

  it('deleting a synced request makes room: the parked one goes out in the same run and the record clears', async () => {
    srv.requestCap = 2;
    const ids = ['a', 'b', 'c'].map(mkReq);
    await dev.eng.__syncTest.runPushOnce();
    dev.q.softDeleteRequest(ids[0]!);
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.get('request', ids[2]!)).toBeTruthy();
    expect(reqRow(ids[2]!)).toMatchObject({ dirty: 0 });
    expect(reqRow(ids[2]!)!.r).not.toBe('0');
    expect(planStatus().refused).toEqual([]);
  });

  it('one delete re-sends only one parked request, the oldest (review 2nd pass #6)', async () => {
    srv.requestCap = 2;
    const ids = ['a', 'b', 'c', 'd', 'e'].map(mkReq);
    // Distinct creation times so "oldest first" is well defined.
    ids.forEach((id, i) => dev.raw.prepare('UPDATE api_requests SET created_at = ? WHERE id = ?').run(1000 + i, id));
    await dev.eng.__syncTest.runPushOnce();
    expect(['c', 'd', 'e'].map((_, i) => reqRow(ids[i + 2]!)!.r)).toEqual(['0', '0', '0']);
    const before = srv.bodies.length;
    dev.q.softDeleteRequest(ids[0]!);
    await dev.eng.__syncTest.runPushOnce();
    const resent = srv.bodies
      .slice(before)
      .flatMap((b) => (b as { changes: Array<{ table: string; rowId: string; op: string }> }).changes)
      .filter((c) => c.table === 'request' && c.op === 'upsert')
      .map((c) => c.rowId);
    expect(resent).toEqual([ids[2]]);
    expect(srv.get('request', ids[2]!)).toBeTruthy();
    expect([reqRow(ids[3]!)!.r, reqRow(ids[4]!)!.r]).toEqual(['0', '0']);
    expect([reqRow(ids[3]!)!.dirty, reqRow(ids[4]!)!.dirty]).toEqual([0, 0]);
  });

  it('an edit of a parked request retries it (refused again while full, no loop)', async () => {
    srv.requestCap = 1;
    const [, b] = ['a', 'b'].map(mkReq);
    await dev.eng.__syncTest.runPushOnce();
    dev.q.updateRequest(b!, { name: 'b2' });
    const n = srv.bodies.length;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.bodies.length).toBe(n + 1);
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.bodies.length).toBe(n + 1);
    expect(reqRow(b!)).toEqual({ dirty: 0, r: '0' });
  });

  it('refused mocks: the row syncs without them, the local list stays (a pull never overwrites it) until it fits', async () => {
    srv.mocksCap = 2;
    const c = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'C' })!.id as string;
    dev.q.updateCollection(c, { mocks: [mockDef('m1'), mockDef('m2'), mockDef('m3')] });
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.get('collection', c)?.data?.mocks).toEqual([]);
    const local = () => {
      const m = dev.q.getCollection(c)!.mocks as unknown;
      return (typeof m === 'string' ? JSON.parse(m) : m) as unknown[];
    };
    expect(local()).toHaveLength(3);
    expect(planStatus().refused).toEqual([{ workspaceId: WS, count: 1, limits: { mocksPerCollection: 2 } }]);
    // A teammate renames the collection: the pull keeps our 3 mocks.
    srv.put('collection', c, { id: c, name: 'Renamed', mocks: [] });
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(dev.q.getCollection(c)!.name).toBe('Renamed');
    expect(local()).toHaveLength(3);
    // Still over the cap: a later push leaves the mocks out (nothing refused).
    dev.q.updateCollection(c, { description: 'd' });
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes.at(-1)!.changes[0]!.data).not.toHaveProperty('mocks');
    // Shrunk to the cap: they go out and the record clears.
    dev.q.updateCollection(c, { mocks: [mockDef('m1'), mockDef('m2')] });
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.get('collection', c)?.data?.mocks).toHaveLength(2);
    expect(planStatus().refused).toEqual([]);
  });
});

describe('plan read-only (readOnly: "plan")', () => {
  it('every main-process write path in a plan read-only workspace gives the plan wording, never the viewer text (UI D2)', async () => {
    const { isPlanReadOnlyError, readOnlyErrorFrom, PLAN_READ_ONLY_MESSAGE, VIEWER_READ_ONLY_MESSAGE } = await import('../db/readonly');
    const q = dev.q;
    const col = q.createCollection({ workspaceId: WS, parentId: null, name: 'c' })!;
    const req = q.createRequest({ workspaceId: WS, collectionId: col.id, name: 'r', method: 'GET', url: 'http://x' })!;
    const env = q.createEnvironment({ workspaceId: WS, name: 'e' })!;
    const chain = q.createChain({ workspaceId: WS, name: 'b' }) as { id: string; updatedAt: number };
    q.setGlobal(WS, 'k', 'v');
    q.setWorkspacePlanReadOnly(WS, true);
    // The same query functions the IPC handlers, MCP tools and imports call.
    const writes: Record<string, () => unknown> = {
      'collection:create': () => q.createCollection({ workspaceId: WS, parentId: null, name: 'c2' }),
      'collection:update': () => q.updateCollection(col.id, { name: 'c3' }),
      'collection:duplicate': () => q.duplicateCollection(col.id),
      'collection:delete': () => q.softDeleteCollection(col.id),
      'apiRequest:create': () => q.createRequest({ workspaceId: WS, collectionId: null, name: 'r2', method: 'GET', url: 'http://x' }),
      'apiRequest:update': () => q.updateRequest(req.id, { name: 'r3' }),
      'apiRequest:delete': () => q.softDeleteRequest(req.id),
      'environment:create': () => q.createEnvironment({ workspaceId: WS, name: 'e2' }),
      'environment:update': () => q.updateEnvironment(env.id, { name: 'e3' }),
      'environment:delete': () => q.softDeleteEnvironment(env.id),
      // setGlobal is a script write kept on this device (allowed, like for viewers);
      // editing the shared list is the write that must be refused.
      'globals:save': () => q.saveGlobals(WS, [{ key: 'shared', value: 'x', enabled: true }]),
      'chain:create': () => q.createChain({ workspaceId: WS, name: 'b2' }),
      'chain:save': () => q.saveChain({ id: chain.id, name: 'b3', baseUpdatedAt: chain.updatedAt }),
      'chain:delete': () => q.deleteChain(chain.id),
    };
    for (const [channel, write] of Object.entries(writes)) {
      let err: unknown = null;
      try {
        write();
      } catch (e) {
        err = e;
      }
      expect(err, channel).toBeTruthy();
      expect(isPlanReadOnlyError(err), channel).toBe(true);
      const mapped = readOnlyErrorFrom(err);
      expect(mapped.message, channel).toContain(PLAN_READ_ONLY_MESSAGE);
      expect(mapped.message, channel).not.toContain(VIEWER_READ_ONLY_MESSAGE);
    }
    // A real viewer keeps the viewer wording.
    q.setWorkspacePlanReadOnly(WS, false);
    q.setWorkspaceRole(WS, 'VIEWER');
    let viewerErr: unknown = null;
    try {
      q.createRequest({ workspaceId: WS, collectionId: null, name: 'v', method: 'GET', url: 'http://x' });
    } catch (e) {
      viewerErr = e;
    }
    expect(isPlanReadOnlyError(viewerErr)).toBe(false);
    expect(readOnlyErrorFrom(viewerErr).message).toContain(VIEWER_READ_ONLY_MESSAGE);
    q.setWorkspaceRole(WS, 'OWNER');
  });

  it('every MCP write tool in a plan read-only workspace reports the plan wording (UI round 2, incl. import_collection)', async () => {
    const { PLAN_READ_ONLY_MESSAGE, VIEWER_READ_ONLY_MESSAGE } = await import('../db/readonly');
    const { callTool, toolErrorMessage } = await import('../mcp/tools');
    const q = dev.q;
    const col = q.createCollection({ workspaceId: WS, parentId: null, name: 'c' })!;
    const req = q.createRequest({ workspaceId: WS, collectionId: col.id, name: 'r', method: 'GET', url: 'http://x' })!;
    const env = q.createEnvironment({ workspaceId: WS, name: 'e' })!;
    q.setWorkspacePlanReadOnly(WS, true);
    // Main-process MCP tools that write synced data. Chain tools go through the
    // renderer (lib/chain/mcp-ops.ts, blockedWriteText); read tools, send_request,
    // export, set_active_environment (device-local) and create_workspace (no
    // workspace yet) are not refused.
    const curl = "curl -X POST 'http://x/y'";
    const writes: Record<string, Record<string, unknown>> = {
      create_collection: { workspaceId: WS, name: 'c2' },
      update_collection: { id: col.id, name: 'c3' },
      delete_collection: { id: col.id },
      create_request: { workspaceId: WS, name: 'r2', method: 'GET', url: 'http://x' },
      update_request: { id: req.id, name: 'r3' },
      delete_request: { id: req.id },
      import_collection: { workspaceId: WS, source: 'curl', content: curl },
      create_environment: { workspaceId: WS, name: 'e2' },
      update_environment: { id: env.id, name: 'e3' },
    };
    for (const [tool, args] of Object.entries(writes)) {
      let message: string | null = null;
      try {
        await callTool(tool, args);
      } catch (e) {
        message = toolErrorMessage(e);
      }
      expect(message, tool).toContain(PLAN_READ_ONLY_MESSAGE);
      expect(message, tool).not.toContain(VIEWER_READ_ONLY_MESSAGE);
    }
    // A real viewer still gets the viewer wording from import.
    q.setWorkspacePlanReadOnly(WS, false);
    q.setWorkspaceRole(WS, 'VIEWER');
    let viewerMsg = '';
    try {
      await callTool('import_collection', { workspaceId: WS, source: 'curl', content: curl });
    } catch (e) {
      viewerMsg = toolErrorMessage(e);
    }
    expect(viewerMsg).toContain(VIEWER_READ_ONLY_MESSAGE);
    q.setWorkspaceRole(WS, 'OWNER');
  });

  it('the list locks the workspace like a viewer: local writes refused, pending rows kept and not pushed; renewal pushes them', async () => {
    const pending = mkReq('before');
    srv.readOnly = true;
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    expect(dev.q.getWorkspace(WS)!.planReadOnly).toBe(true);
    expect(() => mkReq('blocked')).toThrow(/WORKSPACE_READ_ONLY/);
    const n = srv.pushes.length + srv.bodies.length;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes.length + srv.bodies.length).toBe(n);
    expect(planStatus().pending).toEqual({ count: 1, workspaceIds: [WS] });
    expect(dev.eng.__syncTest.syncStatus().viewOnlyPending.count).toBe(0);
    expect(dev.eng.__syncTest.syncStatus().pendingChanges).toBe(0);

    srv.readOnly = false;
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    expect(dev.q.getWorkspace(WS)!.planReadOnly).toBe(false);
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.get('request', pending)).toBeTruthy();
  });

  it('a 403 PLAN_READ_ONLY on a stale flag: one list refresh, then parked without an error state', async () => {
    mkReq('x');
    srv.readOnly = true; // the server lapsed, the desktop has not listed yet
    const lists = srv.lists;
    await dev.eng.__syncTest.runPushOnce().catch(() => undefined);
    await vi.waitFor(() => expect(dev.q.getWorkspace(WS)!.planReadOnly).toBe(true));
    expect(srv.lists).toBe(lists + 1);
    expect(dev.eng.__syncTest.status().state).not.toBe('error');
    // No loop: further ticks neither push nor refresh.
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.lists).toBe(lists + 1);
  });
});

describe('account plan and the SSE account event', () => {
  it('the list stores the account; old servers report none', async () => {
    srv.account = { personal: { plan: 'PRO', state: 'grace', graceUntil: '2026-12-17T00:00:00.000Z' } };
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    expect(planStatus().account).toEqual(srv.account);
    srv.modern = false;
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    expect(planStatus().account).toBeNull();
  });

  it('a burst of account events runs one refresh (plus one if events arrived during it); change events are untouched', async () => {
    const lists = srv.lists;
    for (let i = 0; i < 5; i++) dev.eng.__syncTest.handleSseEvent(WS, 'event: account\ndata: {"type":"account"}');
    await vi.waitFor(() => expect(srv.lists).toBe(lists + 2));
    await new Promise((r) => setTimeout(r, 20));
    expect(srv.lists).toBe(lists + 2);
  });

  it('account refreshes are single-flight: events during a slow refresh never start a second one in parallel', async () => {
    srv.listDelayMs = 30;
    srv.maxListsInFlight = 0;
    const lists = srv.lists;
    const fire = () => dev.eng.__syncTest.handleSseEvent(WS, 'event: account\ndata: {"type":"account"}');
    fire();
    // Fan-out from several company workspaces, spread over the first refresh.
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 5));
      fire();
    }
    await vi.waitFor(() => expect(srv.lists).toBe(lists + 2));
    await new Promise((r) => setTimeout(r, 80));
    expect(srv.lists).toBe(lists + 2);
    expect(srv.maxListsInFlight).toBe(1);
    srv.listDelayMs = 0;
  });
});

describe('new desktop, old server', () => {
  it('no refused field and no account: F3 behaviour, every row syncs, no plan state', async () => {
    srv.modern = false;
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    const ids = ['a', 'b', 'c'].map(mkReq);
    await dev.eng.__syncTest.runPushOnce();
    for (const id of ids) expect(srv.get('request', id)).toBeTruthy();
    expect(planStatus()).toEqual({ account: null, refused: [], pending: { count: 0, workspaceIds: [] } });
    expect(dev.q.getWorkspace(WS)!.planReadOnly).toBe(false);
  });
});
