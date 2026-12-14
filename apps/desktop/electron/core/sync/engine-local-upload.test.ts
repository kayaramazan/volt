// "Sync this workspace": a workspace made while signed out is uploaded to the
// signed-in account. Runs the REAL queries + engine on node:sqlite against the
// fake backend of engine-real.harness.ts (same setup as engine-real.test.ts).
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
const WS2 = '22222222-2222-4222-8222-222222222222';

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
  srv = new FakeServer(3, [{ id: WS, name: 'W' }]);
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

const LOCAL = '33333333-3333-4333-8333-333333333333';

/** A workspace made while signed out, with a collection, a request edited twice, an environment and a deleted request. */
function seedLocal(d: Dev) {
  d.q.createWorkspace({ id: LOCAL, name: 'Offline work', localOnly: true, ownerUserId: null, ownerTeamId: null });
  const c = d.q.createCollection({ workspaceId: LOCAL, parentId: null, name: 'Payments' })!;
  const r = d.q.createRequest({ workspaceId: LOCAL, collectionId: c.id, name: 'List invoices', method: 'GET', url: 'https://api.test/invoices' })!;
  d.q.updateRequest(r.id, { url: 'https://api.test/v2/invoices' });
  const gone = d.q.createRequest({ workspaceId: LOCAL, collectionId: c.id, name: 'Old', method: 'GET', url: 'https://api.test/old' })!;
  d.q.softDeleteRequest(gone.id);
  const e = d.q.createEnvironment({ workspaceId: LOCAL, name: 'Dev' })!;
  return { collectionId: c.id as string, requestId: r.id as string, goneId: gone.id as string, envId: e.id as string };
}

describe('Sync this workspace', () => {
  it('before: a signed-out workspace is never pushed, even when signed in', async () => {
    seedLocal(dev);
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(0);
    expect(dev.q.isNeverSyncedWorkspace(LOCAL)).toBe(true);
  });

  it('after promoting, one push uploads every live row in full and nothing that was deleted', async () => {
    const ids = seedLocal(dev);
    srv.workspaces.push({ id: LOCAL, name: 'Offline work' }); // the handler registered it under the same id
    const ws = dev.q.promoteWorkspaceToCloud(LOCAL, 'u1')!;
    expect(ws.localOnly).toBe(false);
    expect(ws.ownerUserId).toBe('u1');
    expect(ws.dirty).toBe(true);
    // The deleted request never reached the server, so it is dropped rather than sent as a delete.
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM api_requests WHERE id = ?').get(ids.goneId)!.n).toBe(0);

    await dev.eng.__syncTest.runPushOnce();

    const sent = srv.pushes.flatMap((p) => p.changes);
    expect(sent.every((c) => c.op === 'upsert')).toBe(true);
    expect(srv.get('collection', ids.collectionId)?.data?.name).toBe('Payments');
    expect(srv.get('request', ids.requestId)?.data).toMatchObject({ name: 'List invoices', method: 'GET', url: 'https://api.test/v2/invoices' });
    expect(srv.get('environment', ids.envId)?.data?.name).toBe('Dev');
    expect(srv.get('request', ids.goneId)).toBeUndefined();
    // Everything acked: nothing left to push, and the workspace is a regular synced one.
    expect(dev.q.countUnpushedRows(LOCAL)).toBe(0);
    expect(dev.q.isNeverSyncedWorkspace(LOCAL)).toBe(false);
  });

  it('a second device signed in to the same account receives the uploaded collection', async () => {
    const ids = seedLocal(dev);
    srv.workspaces.push({ id: LOCAL, name: 'Offline work' });
    dev.q.promoteWorkspaceToCloud(LOCAL, 'u1');
    await dev.eng.__syncTest.runPushOnce();

    // Device B: a fresh profile against the same server. The fake server does not
    // scope rows by workspace, so it lists only the uploaded one.
    srv.workspaces = [{ id: LOCAL, name: 'Offline work' }];
    dev.conn.closeDb();
    dev.eng.stopSync();
    h.dir = tmpDir();
    dirs.push(h.dir);
    dev = await boot();
    const out = await dev.eng.__syncTest.refreshRemoteWorkspaces();
    expect(out.added).toContain(LOCAL);
    const names = dev.q.listCollections(LOCAL).map((c: { name: string }) => c.name);
    expect(names).toContain('Payments');
    const reqs = dev.q.listRequests(LOCAL) as Array<{ id: string; url: string }>;
    expect(reqs.find((r) => r.id === ids.requestId)?.url).toBe('https://api.test/v2/invoices');
  });

  it('an offline copy of a workspace this account lost access to cannot be promoted', async () => {
    mkWs(dev, WS2);
    dev.q.createCollection({ workspaceId: WS2, parentId: null, name: 'Shared' });
    srv.workspaces.push({ id: WS2, name: 'W' });
    await dev.eng.__syncTest.runPushOnce();
    // Access lost with nothing unpushed would remove it; keep an unpushed edit so it becomes an offline copy.
    dev.q.createCollection({ workspaceId: WS2, parentId: null, name: 'Unpushed' });
    await dev.eng.__syncTest.refreshRemoteWorkspaces(); // records WS2 as known
    srv.workspaces = srv.workspaces.filter((w) => w.id !== WS2);
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    const copy = dev.q.getWorkspace(WS2)!;
    expect(copy.localOnly).toBe(true);
    expect(dev.q.isNeverSyncedWorkspace(WS2)).toBe(false);
  });
});
