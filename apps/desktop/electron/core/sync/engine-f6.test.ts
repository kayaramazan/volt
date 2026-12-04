// F6-02 desktop side on the REAL stack (folder editors column, v4 gate, refused rows)
// F3 round 2 functional tests on the REAL stack: engine.ts + queries.ts +
// connection.ts migrations (drizzle) on node:sqlite via a better-sqlite3 shim,
// against a fake backend with revisions (engine-real.harness.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeServer, fs, tmpDir } from './engine-real.harness';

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

type Raw = {
  prepare(sql: string): { get(...a: unknown[]): Record<string, unknown> | undefined; all(...a: unknown[]): Array<Record<string, unknown>>; run(...a: unknown[]): unknown };
};

interface Dev {
  q: typeof import('../db/queries');
  eng: typeof import('./engine');
  conn: typeof import('../db/connection');
  raw: Raw;
}

/** (Re)start the app on the profile in `h.dir`: fresh module state, same DB file. */
async function boot(prev?: Dev): Promise<Dev> {
  prev?.conn.closeDb();
  prev?.eng.stopSync();
  vi.resetModules();
  const q = await import('../db/queries');
  const eng = await import('./engine');
  const conn = await import('../db/connection');
  return { q, eng, conn, get raw() { return conn.getRawDb() as unknown as Raw; } };
}

let dev: Dev;
let srv: FakeServer;
const dirs: string[] = [];

beforeEach(async () => {
  h.dir = tmpDir();
  dirs.push(h.dir);
  h.user = 'u1';
  h.token = 'tok';
  h.events = [];
  srv = new FakeServer(4, [{ id: WS, name: 'W' }]);
  h.fetch = srv.fetch;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dev = await boot();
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

function mkWs(d: Dev, id = WS) {
  d.q.createWorkspace({ id, name: 'W', localOnly: false });
}

const state = (d: Dev, k: string) => d.q.getState(k);
const COL = (id: string, extra: Record<string, unknown> = {}) => ({
  id, parentId: null, name: 'C', description: '', sortOrder: 0, variables: [], auth: { type: 'inherit' }, headers: [], mocks: [], ...extra,
});
const REQ = (id: string, collectionId: string | null, extra: Record<string, unknown> = {}) => ({
  id, collectionId, name: 'R', method: 'GET', url: 'http://x', headers: [], queryParams: [], pathVariables: [], bodyType: 'none', body: { type: 'none' },
  auth: { type: 'none' }, preRequestScript: '', postResponseScript: '', description: '', examples: [], sortOrder: 0, ...extra,
});
const U1 = '33333333-3333-4333-8333-333333333333';
const COL_ID = '44444444-4444-4444-8444-444444444444';
const REQ_ID = '55555555-5555-4555-8555-555555555555';

describe('F6-02 folder editors column', () => {
  it('a pulled collection stores editors; the list returns them parsed at server v4', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [U1] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    const row = dev.raw.prepare('SELECT editors FROM collections WHERE id = ?').get(COL_ID);
    expect(row?.editors).toBe(JSON.stringify([U1]));
    const list = dev.q.listCollections(WS) as Array<{ id: string; editors: string[] | null }>;
    expect(list.find((c) => c.id === COL_ID)?.editors).toEqual([U1]);
  });

  it('at v4 an absent or null `editors` clears the rule; [] stays owners-only', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect((dev.q.listCollections(WS) as Array<{ editors: string[] | null }>)[0]!.editors).toEqual([]);
    srv.put('collection', COL_ID, COL(COL_ID, { name: 'renamed' }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect((dev.q.listCollections(WS) as Array<{ editors: string[] | null }>)[0]!.editors).toBeNull();
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [U1] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: null }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect((dev.q.listCollections(WS) as Array<{ editors: string[] | null }>)[0]!.editors).toBeNull();
  });

  it('a rollback to a v3 backend turns the rule off in the list without losing the stored value', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [U1] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    srv.version = 3;
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(state(dev, 'sync.serverVersion')).toBe('3');
    expect((dev.q.listCollections(WS) as Array<{ editors: string[] | null }>)[0]!.editors).toBeNull();
    expect(dev.raw.prepare('SELECT editors FROM collections WHERE id = ?').get(COL_ID)?.editors).toBe(JSON.stringify([U1]));
  });

  it('first sight of v4 backfills editors of rows pulled earlier (one pull, own entry)', async () => {
    mkWs(dev);
    srv.version = 3;
    srv.put('collection', COL_ID, COL(COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(JSON.parse(state(dev, `sync.backfill.${WS}`) ?? '[]')).not.toContain('editors');
    // The server is upgraded; the row got its rule at an older revision than our cursor.
    srv.rows.get(`collection:${COL_ID}`)!.data = COL(COL_ID, { editors: [U1] });
    srv.version = 4;
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(dev.raw.prepare('SELECT editors FROM collections WHERE id = ?').get(COL_ID)?.editors).toBe(JSON.stringify([U1]));
    expect(JSON.parse(state(dev, `sync.backfill.${WS}`) ?? '[]')).toContain('editors');
  });

  it('push never carries editors (the server keeps the stored list)', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [U1] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateCollection(COL_ID, { name: 'mine' });
    await dev.eng.__syncTest.runPushOnce();
    const sent = srv.pushes.flatMap((p) => p.changes).find((c) => c.table === 'collection');
    expect(sent?.data).toBeTruthy();
    expect('editors' in (sent!.data as object)).toBe(false);
  });
});

describe('F6-02 refused rows (folderReadOnly)', () => {
  function refuseOnce(table: 'request' | 'collection', rowId: string, current: Record<string, unknown> | undefined, deleted = false) {
    let done = false;
    srv.pushHook = () => {
      if (done) return null;
      done = true;
      return Response.json({
        newRevision: String(srv.rev),
        applied: [],
        refused: [{ table, rowId, limit: 'folderReadOnly', max: 0, plan: 'BUSINESS', ...(current ? { current } : {}), ...(deleted ? { deleted: true } : {}) }],
      });
    };
  }

  it('a refused request is replaced by the server copy and our edit is kept as a conflict', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    srv.put('request', REQ_ID, REQ(REQ_ID, COL_ID, { name: 'server name' }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateRequest(REQ_ID, { name: 'my edit' });
    refuseOnce('request', REQ_ID, { op: 'upsert', revision: String(srv.rev), data: REQ(REQ_ID, COL_ID, { name: 'server name' }) });
    await dev.eng.__syncTest.runPushOnce();
    const row = dev.raw.prepare('SELECT name, dirty FROM api_requests WHERE id = ?').get(REQ_ID);
    expect(row).toMatchObject({ name: 'server name', dirty: 0 });
    const conflicts = dev.raw.prepare('SELECT "table" t, row_id r, previous_state p, overwritten_by_name n FROM conflict_log').all();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ t: 'request', r: REQ_ID, n: 'a read-only folder' });
    expect(JSON.parse(String(conflicts[0]!.p)).name).toBe('my edit');
    // no loop: the next push has nothing to send
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(0);
  });

  it('a request with a group list is overwritten whole (no merge that would stay dirty)', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    srv.put('request', REQ_ID, REQ(REQ_ID, COL_ID, { name: 'server name', url: 'http://server' }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateRequest(REQ_ID, { url: 'http://mine' });
    refuseOnce('request', REQ_ID, { op: 'upsert', revision: String(srv.rev), data: REQ(REQ_ID, COL_ID, { name: 'server name', url: 'http://server' }) });
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT url, dirty FROM api_requests WHERE id = ?').get(REQ_ID)).toMatchObject({ url: 'http://server', dirty: 0 });
  });

  it('a refused delete restores the row from the server copy; a refusal without a copy applies nothing', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.softDeleteCollection(COL_ID);
    refuseOnce('collection', COL_ID, { op: 'upsert', revision: String(srv.rev), data: COL(COL_ID, { editors: [] }) });
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT deleted_at d FROM collections WHERE id = ?').get(COL_ID)!.d).toBeNull();
    // any leftover mocks re-queue goes out on the next tick and settles
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT deleted_at d, dirty FROM collections WHERE id = ?').get(COL_ID)).toMatchObject({ d: null, dirty: 0 });
  });

  it('the server deleted the row: a refused edit removes the local copy and keeps the work as a conflict', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    srv.put('request', REQ_ID, REQ(REQ_ID, COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateRequest(REQ_ID, { name: 'my edit' });
    refuseOnce('request', REQ_ID, undefined, true);
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT deleted_at d, dirty FROM api_requests WHERE id = ?').get(REQ_ID)).toMatchObject({ dirty: 0 });
    expect(dev.raw.prepare('SELECT deleted_at d FROM api_requests WHERE id = ?').get(REQ_ID)!.d).not.toBeNull();
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM conflict_log').get()!.n).toBe(1);
  });

  it('a malformed refusal (no copy, not deleted) never deletes local work', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { editors: [] }));
    srv.put('request', REQ_ID, REQ(REQ_ID, COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateRequest(REQ_ID, { name: 'my edit' });
    refuseOnce('request', REQ_ID, undefined);
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT name, deleted_at d FROM api_requests WHERE id = ?').get(REQ_ID)).toMatchObject({ name: 'my edit', d: null });
    // parked: not dirty, so the next ticks do not push it again
    expect(dev.raw.prepare('SELECT dirty FROM api_requests WHERE id = ?').get(REQ_ID)!.dirty).toBe(0);
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(0);
  });

  it('plan refusals still park the row (unchanged), folder refusals do not', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID));
    srv.put('request', REQ_ID, REQ(REQ_ID, COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateRequest(REQ_ID, { name: 'my edit' });
    let done = false;
    srv.pushHook = () => {
      if (done) return null;
      done = true;
      return Response.json({
        newRevision: String(srv.rev),
        applied: [],
        refused: [{ table: 'request', rowId: REQ_ID, limit: 'requestsPerWorkspace', max: 1, plan: 'FREE' }],
      });
    };
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.raw.prepare('SELECT name, dirty, remote_revision r FROM api_requests WHERE id = ?').get(REQ_ID)).toMatchObject({ name: 'my edit', dirty: 0, r: '0' });
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM conflict_log').get()!.n).toBe(0);
  });
});

describe('F6b fork link column and withForkSync', () => {
  const FORK_ID = '66666666-6666-4666-8666-666666666666';

  it('a pulled fork root stores fork_id; the list returns it; an absent field keeps it', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { forkId: FORK_ID }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(dev.raw.prepare('SELECT fork_id FROM collections WHERE id = ?').get(COL_ID)?.fork_id).toBe(FORK_ID);
    expect((dev.q.listCollections(WS) as Array<{ forkId: string | null }>)[0]!.forkId).toBe(FORK_ID);
    srv.put('collection', COL_ID, COL(COL_ID, { name: 'renamed' }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect((dev.q.listCollections(WS) as Array<{ forkId: string | null }>)[0]!.forkId).toBe(FORK_ID);
    srv.put('collection', COL_ID, COL(COL_ID, { forkId: 'garbage' }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect((dev.q.listCollections(WS) as Array<{ forkId: string | null }>)[0]!.forkId).toBeNull();
  });

  it('push never carries forkId (server-managed)', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID, { forkId: FORK_ID }));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateCollection(COL_ID, { name: 'mine' });
    await dev.eng.__syncTest.runPushOnce();
    const sent = srv.pushes.flatMap((p) => p.changes).find((c) => c.table === 'collection');
    expect(sent?.data).toBeTruthy();
    expect('forkId' in (sent!.data as object)).toBe(false);
  });

  it('signed out: the call is refused before anything runs', async () => {
    mkWs(dev);
    h.token = null;
    const fn = vi.fn(async () => ({ ok: true as const, data: 1 }));
    const res = await dev.eng.withForkSync({ lockWorkspaceId: WS, pushIds: [], requireClean: [], pullAfter: false }, fn);
    expect(res).toEqual({ ok: false, code: 'SIGNED_OUT' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('pushes pending edits first, runs the call, then pulls the locked workspace', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateCollection(COL_ID, { name: 'mine' });
    const fn = vi.fn(async () => {
      // The edit reached the server before the fork call ran.
      expect(srv.pushes.length).toBeGreaterThan(0);
      srv.put('collection', '77777777-7777-4777-8777-777777777777', COL('77777777-7777-4777-8777-777777777777', { name: 'from merge' }));
      return { ok: true as const, data: 'done' };
    });
    const res = await dev.eng.withForkSync({ lockWorkspaceId: WS, pushIds: [WS], requireClean: [WS], pullAfter: true }, fn);
    expect(res).toEqual({ ok: true, data: 'done' });
    expect((dev.q.listCollections(WS) as Array<{ name: string }>).map((c) => c.name)).toContain('from merge');
  });

  it('a workspace that stays dirty refuses with PENDING_EDITS and does not call the server', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateCollection(COL_ID, { name: 'mine' });
    const seeded = { parked: true } as never;
    dev.eng.__syncTest.pushRetry.set(WS, seeded);
    h.fetch = async (p, init) => (p.includes('/sync/push') ? new Response('{}', { status: 500 }) : srv.fetch(p, init));
    const fn = vi.fn(async () => ({ ok: true as const, data: 1 }));
    const res = await dev.eng.withForkSync({ lockWorkspaceId: WS, pushIds: [WS], requireClean: [WS], pullAfter: true }, fn);
    expect(res).toEqual({ ok: false, code: 'PENDING_EDITS' });
    expect(fn).not.toHaveBeenCalled();
    // The failed push's backoff state is not wiped by the fork call.
    expect(dev.eng.__syncTest.pushRetry.get(WS)).toBe(seeded);
  });

  it('a stale workspace dirty flag (no dirty row behind it) does not block the call and is cleared', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.raw.prepare('UPDATE workspaces SET dirty = 1 WHERE id = ?').run(WS);
    const fn = vi.fn(async () => ({ ok: true as const, data: 'reached' }));
    const res = await dev.eng.withForkSync({ lockWorkspaceId: WS, pushIds: [WS], requireClean: [WS], pullAfter: false }, fn);
    expect(res).toEqual({ ok: true, data: 'reached' });
    expect(fn).toHaveBeenCalled();
    expect(dev.raw.prepare('SELECT dirty FROM workspaces WHERE id = ?').get(WS)?.dirty).toBe(0);
  });

  it('a real dirty row that cannot be pushed still refuses', async () => {
    mkWs(dev);
    srv.put('collection', COL_ID, COL(COL_ID));
    await dev.eng.__syncTest.pullWorkspace(WS);
    dev.q.updateCollection(COL_ID, { name: 'mine' });
    h.fetch = async (p, init) => (p.includes('/sync/push') ? new Response('{}', { status: 500 }) : srv.fetch(p, init));
    const res = await dev.eng.withForkSync({ lockWorkspaceId: WS, pushIds: [WS], requireClean: [WS], pullAfter: false }, async () => ({ ok: true as const, data: 1 }));
    expect(res).toEqual({ ok: false, code: 'PENDING_EDITS' });
  });
});
