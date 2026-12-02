// F3 round 2 functional tests on the REAL stack: engine.ts + queries.ts +
// connection.ts migrations (drizzle) on node:sqlite via a better-sqlite3 shim,
// against a fake backend with revisions (engine-real.harness.ts).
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
function collWithMocks(d: Dev, mocks: unknown[], ws = WS) {
  const c = d.q.createCollection({ workspaceId: ws, parentId: null, name: 'C' })!;
  d.q.updateCollection(c.id, { mocks });
  return c.id as string;
}
const state = (d: Dev, k: string) => d.q.getState(k);

describe('harness smoke', () => {
  it('real queries + engine run on the shim: a push sends a collection', async () => {
    mkWs(dev);
    dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'C' });
    await dev.eng.__syncTest.pushWorkspace(WS);
    expect(srv.pushes).toHaveLength(1);
    expect(srv.pushes[0]!.changes.map((c) => c.table)).toEqual(['collection']);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM collections WHERE dirty = 1').get()!.n).toBe(0);
  });
});

const board = (n = 1) => ({
  nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, requestId: `r${i}`, x: i, y: 0, extracts: [] })),
  edges: [],
  stopOnFailure: true,
  failOnHttpError: true,
});
const gvars = (v = 'v') => [{ key: 'k', value: v, enabled: true }];
const colRow = (d: Dev, id: string) =>
  d.raw.prepare('SELECT id, mocks, dirty, updated_at, remote_revision FROM collections WHERE id = ?').get(id) as {
    id: string; mocks: string; dirty: number; updated_at: number; remote_revision: string;
  };
const localMocks = (d: Dev, id: string) => (JSON.parse(colRow(d, id).mocks) as Array<{ id: string }>).map((m) => m.id);
const srvMocks = (id: string) => ((srv.get('collection', id)?.data?.mocks ?? []) as Array<{ id: string }>).map((m) => m.id);
const pushedTables = () => srv.pushes.flatMap((p) => p.changes.map((c) => c.table));
const conflictRows = (d: Dev) => d.raw.prepare('SELECT "table" t, row_id r FROM conflict_log').all();

describe('R1: server version and mocks gate persist across a restart', () => {
  it('fresh device, nothing stored: the push before the first pull sends no new tables and no mocks, acks nothing it did not send; the first pull then merges and the next push carries everything', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('m1')]);
    dev.q.saveGlobals(WS, gvars());
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    await dev.eng.__syncTest.runPushOnce(); // the 5 s tick, before any pull
    expect(pushedTables()).toEqual(['collection']);
    expect(srvMocks(cid)).toEqual([]);
    expect(colRow(dev, cid).dirty).toBe(0);
    expect(localMocks(dev, cid)).toEqual(['m1']);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM workspace_globals WHERE dirty = 1').get()!.n).toBe(1);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM chain_boards WHERE dirty = 1').get()!.n).toBe(1);

    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(state(dev, 'sync.serverVersion')).toBe('3');
    expect(localMocks(dev, cid)).toEqual(['m1']);
    expect(colRow(dev, cid).dirty).toBe(1); // merge re-queued the mocks
    await dev.eng.__syncTest.runPushOnce();
    expect(srvMocks(cid)).toEqual(['m1']);
    expect(srv.get('globals', WS)).toBeTruthy();
    expect(pushedTables().filter((t) => t === 'chain_board')).toHaveLength(1);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM collections WHERE dirty = 1').get()!.n).toBe(0);
    expect(conflictRows(dev)).toEqual([]);
  });

  it('a teammate pushed other mocks on the same collection before the first pull: both lists survive and nothing is recorded as a conflict', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('mine')]);
    srv.put('collection', cid, { id: cid, parentId: null, name: 'C', description: '', sortOrder: 0, variables: [], auth: { type: 'inherit' }, headers: [], mocks: [mockDef('theirs')] });
    // The local row is dirty and never pulled: the push sends it without mocks and is told to pull first (409).
    await dev.eng.__syncTest.runPushOnce();
    await dev.eng.__syncTest.runPushOnce();
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce();
    expect(localMocks(dev, cid).sort()).toEqual(['mine', 'theirs']);
    expect(srvMocks(cid).sort()).toEqual(['mine', 'theirs']);
  });

  it('stored v3 + stored mocks entry: after a restart the first push carries mocks, globals and boards at once', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('m1')]);
    await dev.eng.__syncTest.pullWorkspace(WS); // learns v3, merges, marks done
    await dev.eng.__syncTest.runPushOnce();
    srv.pushes.length = 0;
    dev = await boot(dev); // restart
    dev.q.updateCollection(cid, { mocks: [mockDef('m1'), mockDef('m2')] });
    dev.q.saveGlobals(WS, gvars('x'));
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    await dev.eng.__syncTest.runPushOnce();
    expect(pushedTables().sort()).toEqual(['chain_board', 'collection', 'globals']);
    expect(srvMocks(cid)).toEqual(['m1', 'm2']);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM collections WHERE dirty = 1').get()!.n).toBe(0);
  });

  // Round 3 #1 (was a defect): an unconfirmed stored version is checked by one pull before a push carrying new tables; a drop unparks.
  it('server rolled back to v1 after v3 was stored: no row is lost; legacy rows still reach the server after the next pull', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('m1')]);
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce();
    dev = await boot(dev);
    srv.version = 1; // rollback
    dev.q.saveGlobals(WS, gvars('x'));
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    const req = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'Edited while rolled back' })!;
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce(); // tick before the first pull: stored version says 3
    const firstTry = [...pushedTables()];
    // Rows are never lost, whatever the old server answered.
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM workspace_globals WHERE dirty = 1').get()!.n).toBe(1);
    expect(dev.raw.prepare('SELECT COUNT(*) n FROM chain_boards WHERE dirty = 1').get()!.n).toBe(1);
    // Next pull teaches v1.
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(state(dev, 'sync.serverVersion')).toBe('1');
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    // The legacy row must now reach the old server without a new edit.
    expect({ firstTry, legacyReached: srv.get('collection', req.id as string) !== undefined, status: dev.eng.__syncTest.status().state }).toEqual({
      firstTry: [],
      legacyReached: true,
      status: 'synced',
    });
    expect(localMocks(dev, cid)).toEqual(['m1']);
  });
});

const rowCount = (d: Dev, sql: string, ...a: unknown[]) => Number(d.raw.prepare(sql).get(...a)!.n);
const evts = (type: string, table?: string) => h.events.filter((e) => e.type === type && (table === undefined || e.table === table));

async function withFakeTimers<T>(fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
  // SSE streams never answer; stopSync aborts them.
  vi.stubGlobal('fetch', (_u: string, init?: RequestInit) =>
    new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
  );
  try {
    return await fn();
  } finally {
    dev.eng.stopSync();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
}

describe('R1: stopSync then startSync, and a second account on the same profile', () => {
  it('stopSync keeps the stored version: the first 5 s push after startSync carries globals, boards and mocks', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('m1')]);
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce();
    dev.eng.stopSync();
    srv.pushes.length = 0;
    dev.q.updateCollection(cid, { mocks: [mockDef('m1'), mockDef('m2')] });
    dev.q.saveGlobals(WS, gvars('x'));
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    await withFakeTimers(async () => {
      dev.eng.startSync();
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(pushedTables().sort()).toEqual(['chain_board', 'collection', 'globals']);
    expect(srvMocks(cid)).toEqual(['m1', 'm2']);
  });

  it('a second account on the same profile and another server (v1): the stored version is re-learned by its first pull; the first account\'s rows are not lost', async () => {
    mkWs(dev);
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(state(dev, 'sync.serverVersion')).toBe('3');
    dev.eng.stopSync(); // sign-out
    h.user = 'u2';
    srv = new FakeServer(1, [{ id: WS2, name: 'W2' }]);
    h.fetch = srv.fetch;
    mkWs(dev, WS2);
    dev.q.saveGlobals(WS2, gvars('x'));
    await dev.eng.__syncTest.pullWorkspace(WS2);
    expect(state(dev, 'sync.serverVersion')).toBe('1');
    await dev.eng.__syncTest.runPushOnce();
    expect(pushedTables().filter((t) => t === 'globals')).toHaveLength(0);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM workspace_globals WHERE dirty = 1')).toBe(1);
    // backfill state is per workspace id: the other account's workspace has none
    expect(state(dev, `sync.backfill.${WS2}`)).toBeNull();
  });
});

describe('R2: the conflict record and data:changed survive a failing backfill, and the next pull does not record it twice', () => {
  const failures: Array<[string, () => Response | Error]> = [
    ['unreachable', () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })],
    ['timeout', () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })],
    ['500', () => new Response('boom', { status: 500 })],
    ['malformed body', () => new Response('<html>not json', { status: 200 })],
  ];
  for (const [name, fail] of failures) {
    it(`backfill ${name}`, async () => {
      mkWs(dev);
      dev.raw.prepare(`UPDATE workspaces SET remote_revision = '5' WHERE id = ?`).run(WS);
      srv.rev = 6;
      dev.q.saveGlobals(WS, gvars('mine')); // dirty local edit
      srv.put('globals', WS, { id: WS, variables: [{ key: 'k', value: 'theirs', enabled: true }] });
      let failing = true;
      srv.pullHook = (u) => (failing && u.searchParams.get('since') === '0' ? fail() : null);
      await dev.eng.__syncTest.pullWorkspace(WS).catch(() => undefined);
      // regular changes applied, remote_revision moved, conflict recorded once, UI told
      expect(dev.raw.prepare('SELECT remote_revision r FROM workspaces WHERE id = ?').get(WS)!.r).toBe('7');
      expect(conflictRows(dev)).toEqual([{ t: 'globals', r: WS }]);
      expect(evts('sync:conflictDetected')).toHaveLength(1);
      expect(evts('data:changed', 'globals').length).toBeGreaterThan(0);
      // next pull (backfill now works) records nothing more
      failing = false;
      await dev.eng.__syncTest.pullWorkspace(WS);
      expect(conflictRows(dev)).toHaveLength(1);
      expect(JSON.parse(state(dev, `sync.backfill.${WS}`)!)).toEqual(['globals', 'chain_board', 'mocks']);
    });
  }

  // Round 3 #3 (was a defect): data:changed is sent before the backfill error is rethrown.
  it('non-conflicting changes applied before an unreachable backfill still tell the UI (data:changed)', async () => {
    mkWs(dev);
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = '5' WHERE id = ?`).run(WS);
    srv.rev = 6;
    srv.put('chain_board', '33333333-3333-4333-8333-333333333333', { id: '33333333-3333-4333-8333-333333333333', name: 'T', board: board() });
    srv.pullHook = (u) => (u.searchParams.get('since') === '0' ? Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) : null);
    await dev.eng.__syncTest.pullWorkspace(WS).catch(() => undefined);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(1);
    expect(evts('data:changed', 'chain_board').length).toBeGreaterThan(0);
  });
});

describe('item 5: first start of this build with dirty imported boards', () => {
  it('count is right at once, the push follows within ~750 ms, the one-off pull happens once per device and adds no timer', async () => {
    mkWs(dev);
    dev.q.createChain({ workspaceId: WS, name: 'A', board: board() });
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    let timersFirst = -1;
    await withFakeTimers(async () => {
      dev.eng.startSync();
      await vi.advanceTimersByTimeAsync(0);
      expect(srv.pulls.length).toBeGreaterThanOrEqual(1);
      expect(state(dev, 'sync.serverVersion')).toBe('3');
      expect(dev.eng.getSyncStatus().pendingChanges).toBe(2);
      await vi.advanceTimersByTimeAsync(800);
      expect(pushedTables()).toEqual(['chain_board', 'chain_board']);
      expect(dev.eng.getSyncStatus().pendingChanges).toBe(0);
      timersFirst = vi.getTimerCount();
    });
    dev.eng.stopSync();
    // second start on the same device: no extra pull for learning the version
    const pullsBefore = srv.pulls.length;
    dev = await boot(dev);
    let timersSecond = -1;
    await withFakeTimers(async () => {
      dev.eng.startSync();
      await vi.advanceTimersByTimeAsync(0);
      expect(srv.pulls.length).toBe(pullsBefore);
      timersSecond = vi.getTimerCount();
    });
    expect(timersFirst).toBeLessThanOrEqual(timersSecond + 1); // at most the debounce one-shot already fired
  });

  it('with the backend unreachable at the first start nothing is lost and the version stays unknown (retry next start)', async () => {
    mkWs(dev);
    dev.q.createChain({ workspaceId: WS, name: 'A', board: board() });
    h.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
    await withFakeTimers(async () => {
      dev.eng.startSync();
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(state(dev, 'sync.serverVersion')).toBeNull();
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards WHERE dirty = 1')).toBe(1);
  });
});

const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const CAP = (n: number) => Array.from({ length: n }, (_, i) => mockDef(`cap${i}`));

describe('R4: losing access to a workspace', () => {
  async function loseAccess(): Promise<{ id: string; localOnly: boolean; name: string }[] | null> {
    await dev.eng.__syncTest.refreshRemoteWorkspaces(); // learn the known list
    srv.workspaces = [];
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    const w = dev.q.listWorkspaces().filter((x) => x.id === WS);
    return w.length ? w.map((x) => ({ id: x.id, localOnly: !!x.localOnly, name: x.name })) : null;
  }

  it('a device-only board (dirty 0, never pushed) keeps the workspace as an offline copy', async () => {
    mkWs(dev);
    const b = dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    dev.raw.prepare(`UPDATE chain_boards SET dirty = 0, remote_revision = '0' WHERE id = ?`).run(b.id);
    dev.raw.prepare(`UPDATE workspaces SET dirty = 0 WHERE id = ?`).run(WS);
    const after = await loseAccess();
    expect(after).toEqual([{ id: WS, localOnly: true, name: 'W (offline copy)' }]);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(1);
  });

  it('a device-only mock list (over the caps) keeps it too', async () => {
    mkWs(dev);
    const c = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'C' })!;
    dev.raw.prepare(`UPDATE collections SET mocks = ?, dirty = 0 WHERE id = ?`).run(JSON.stringify(CAP(101)), c.id);
    dev.raw.prepare(`UPDATE workspaces SET dirty = 0 WHERE id = ?`).run(WS);
    expect((await loseAccess())![0]!.localOnly).toBe(true);
    expect(localMocks(dev, c.id as string)).toHaveLength(101);
  });

  it('nothing unpushed (clean synced rows only) is still removed', async () => {
    mkWs(dev);
    const c = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'C' })!;
    dev.q.createChain({ workspaceId: WS, name: 'B', board: board() });
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce();
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM collections WHERE dirty = 1')).toBe(0);
    expect(rowCount(dev, "SELECT COUNT(*) n FROM chain_boards WHERE dirty = 0 AND remote_revision = '0'")).toBe(0);
    expect(c.id).toBeTruthy();
    expect(await loseAccess()).toBeNull();
  });

  // Round 3 #2 (was a defect): countDeviceOnlyMocks counts clean lists the server has not confirmed (before the merge, or still pending).
  it('mocks acked without their mocks (push before the first pull) are still unpushed: access loss must keep them', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('m1')]);
    await dev.eng.__syncTest.runPushOnce(); // R1 window: collection acked clean, mocks not sent
    expect(colRow(dev, cid).dirty).toBe(0);
    expect(srvMocks(cid)).toEqual([]);
    const after = await loseAccess();
    // DEFECT if removed: m1 exists nowhere else.
    expect(after && after[0]!.localOnly).toBe(true);
  });
});

describe('R5: joining a workspace is one since=0 request', () => {
  const colWire = (id: string, mocks: unknown[]) => ({ id, parentId: null, name: 'C', description: '', sortOrder: 0, variables: [], auth: { type: 'inherit' }, headers: [], mocks });
  it('one pull, all tables applied, globals/chain_board/mocks marked done, mocks and boards present', async () => {
    const cid = '44444444-4444-4444-8444-444444444444';
    srv.put('collection', cid, colWire(cid, [mockDef('t1')]));
    srv.put('globals', WS, { id: WS, variables: [{ key: 'g', value: '1', enabled: true }] });
    srv.put('chain_board', BOARD_ID, { id: BOARD_ID, name: 'T', board: board(2) });
    await dev.eng.__syncTest.refreshRemoteWorkspaces(); // discovers WS, creates it, pulls
    const pulls = srv.pulls.filter((u) => u.searchParams.get('workspaceId') === WS);
    expect(pulls).toHaveLength(1);
    expect(pulls[0]!.searchParams.get('since')).toBe('0');
    expect(JSON.parse(state(dev, `sync.backfill.${WS}`)!)).toEqual(['globals', 'chain_board', 'mocks']);
    expect(localMocks(dev, cid)).toEqual(['t1']);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(1);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM workspace_globals')).toBe(1);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM collections WHERE dirty = 1')).toBe(0);
    // nothing pending is left, and a second pull asks for no backfill
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(srv.pulls.filter((u) => u.searchParams.get('since') === '0')).toHaveLength(1);
  });

  it('a device that already has local mocks for the same collection: the union survives the single request, local mock wins on the same id, and the union is pushed', async () => {
    const cid = '44444444-4444-4444-8444-444444444444';
    srv.put('collection', cid, colWire(cid, [mockDef('t1'), mockDef('same', { status: 201 })]));
    // device: offline copy rejoining (never pulled), same collection id with its own mocks
    mkWs(dev);
    dev.raw.prepare('INSERT INTO collections (id, workspace_id, name, mocks, dirty, remote_revision, created_at, updated_at, sort_order, variables, auth, headers, description) VALUES (?, ?, ?, ?, 1, ?, 1, 2, 0, ?, ?, ?, ?)')
      .run(cid, WS, 'C', JSON.stringify([mockDef('mine'), mockDef('same', { status: 418 })]), '0', '[]', '{"type":"inherit"}', '[]', '');
    await dev.eng.__syncTest.pullWorkspace(WS);
    const got = JSON.parse(colRow(dev, cid).mocks) as Array<{ id: string; status: number }>;
    expect(got.map((m) => m.id).sort()).toEqual(['mine', 'same', 't1']);
    expect(got.find((m) => m.id === 'same')!.status).toBe(418);
    expect(colRow(dev, cid).dirty).toBe(1);
    await dev.eng.__syncTest.runPushOnce();
    expect(srvMocks(cid).sort()).toEqual(['mine', 'same', 't1']);
    expect(((srv.get('collection', cid)!.data!.mocks as Array<{ id: string; status: number }>).find((m) => m.id === 'same'))!.status).toBe(418);
  });
});

describe('R7: a pull that changes content always moves updated_at forward', () => {
  it('local updated_at ahead of the clock: the pull still moves it past the renderer base; the stale guard rejects the save', async () => {
    mkWs(dev);
    const b = dev.q.createChain({ workspaceId: WS, name: 'B', board: board(1) });
    const base = Date.now() + 60_000;
    dev.raw.prepare(`UPDATE chain_boards SET updated_at = ?, dirty = 0, remote_revision = '1' WHERE id = ?`).run(base, b.id);
    srv.rev = 5;
    srv.put('chain_board', b.id, { id: b.id, name: 'B', board: board(3) });
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = '5' WHERE id = ?`).run(WS);
    await dev.eng.__syncTest.pullWorkspace(WS);
    const row = dev.raw.prepare('SELECT updated_at, node_count FROM chain_boards WHERE id = ?').get(b.id)!;
    expect(Number(row.node_count)).toBe(3);
    expect(Number(row.updated_at)).toBeGreaterThan(base);
    expect(() => dev.q.saveChain({ id: b.id as string, board: board(2), baseUpdatedAt: base })).toThrow(/CHAIN_STALE|teammate changed/);
  });

  it('same millisecond: Date.now() equals the local updated_at, the pull still advances it by at least 1', async () => {
    mkWs(dev);
    const b = dev.q.createChain({ workspaceId: WS, name: 'B', board: board(1) });
    const X = 1_900_000_000_000;
    dev.raw.prepare(`UPDATE chain_boards SET updated_at = ?, dirty = 0, remote_revision = '1' WHERE id = ?`).run(X, b.id);
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = '5' WHERE id = ?`).run(WS);
    srv.rev = 5;
    srv.put('chain_board', b.id, { id: b.id, name: 'B', board: board(2) });
    const spy = vi.spyOn(Date, 'now').mockReturnValue(X);
    try {
      await dev.eng.__syncTest.pullWorkspace(WS);
    } finally {
      spy.mockRestore();
    }
    expect(Number(dev.raw.prepare('SELECT updated_at u FROM chain_boards WHERE id = ?').get(b.id)!.u)).toBeGreaterThanOrEqual(X + 1);
    expect(() => dev.q.saveChain({ id: b.id as string, board: board(5), baseUpdatedAt: X })).toThrow(/CHAIN_STALE|teammate changed/);
  });

  it('a pull with identical content keeps updated_at (the open editor is not invalidated), and globals follow the same rule', async () => {
    mkWs(dev);
    const b = dev.q.createChain({ workspaceId: WS, name: 'B', board: board(2) });
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce();
    const before = Number(dev.raw.prepare('SELECT updated_at u FROM chain_boards WHERE id = ?').get(b.id)!.u);
    // server echoes it back with jsonb-reordered keys
    const echoed = JSON.parse(JSON.stringify(srv.get('chain_board', b.id as string)!.data));
    echoed.board = { failOnHttpError: true, edges: [], stopOnFailure: true, nodes: echoed.board.nodes.map((n: Record<string, unknown>) => Object.fromEntries(Object.entries(n).reverse())) };
    srv.put('chain_board', b.id as string, echoed);
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(Number(dev.raw.prepare('SELECT updated_at u FROM chain_boards WHERE id = ?').get(b.id)!.u)).toBe(before);
  });
});

const limitRes = (table: string, rowId: string) =>
  Response.json({ error: { code: 'SYNC_ROW_LIMIT', message: 'cap' }, table, rowId }, { status: 400 });
const dirtyBoards = (d: Dev) => rowCount(d, 'SELECT COUNT(*) n FROM chain_boards WHERE dirty = 1');

describe('(a) SYNC_ROW_LIMIT parks only the named row', () => {
  async function ready() {
    mkWs(dev);
    await dev.eng.__syncTest.pullWorkspace(WS); // learn v3, finish the backfill
    const ids = ['A', 'B', 'C'].map((n) => dev.q.createChain({ workspaceId: WS, name: n, board: board() }).id as string);
    const coll = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'Col' })!.id as string;
    return { ids, coll };
  }

  it('the named board is parked (device-only), the rest of the batch is acked, no retry loop, workspace synced', async () => {
    const { ids, coll } = await ready();
    srv.pushHook = (b) => (b.changes.some((c) => c.rowId === ids[1]) ? limitRes('chain_board', ids[1]!) : null);
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes.length).toBe(2); // refused once, resent once
    expect(dirtyBoards(dev)).toBe(0);
    const b = dev.raw.prepare('SELECT dirty, remote_revision r FROM chain_boards WHERE id = ?').get(ids[1]!)!;
    expect(b).toEqual({ dirty: 0, r: '0' });
    expect(srv.get('chain_board', ids[0]!)).toBeTruthy();
    expect(srv.get('chain_board', ids[2]!)).toBeTruthy();
    expect(srv.get('chain_board', ids[1]!)).toBeUndefined();
    expect(srv.get('collection', coll)).toBeTruthy();
    expect(dev.eng.__syncTest.status().state).toBe('synced');
    // further ticks send nothing
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(0);
    expect(dev.q.listChains(WS).find((x) => x.id === ids[1])!.localOnly).toBe(true);
  });

  it('a refused row that is not dirty (clean, already synced) parks the workspace as before', async () => {
    const { ids } = await ready();
    await dev.eng.__syncTest.runPushOnce(); // everything synced, clean
    dev.q.saveGlobals(WS, gvars('x')); // something dirty to push
    srv.pushHook = () => limitRes('chain_board', ids[0]!); // names a clean board
    srv.pushes.length = 0;
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes).toHaveLength(1);
    expect(dev.eng.__syncTest.status().state).toBe('error');
    expect(dev.eng.__syncTest.pushRetry.get(WS)?.parked).toBe(true);
    expect(rowCount(dev, "SELECT COUNT(*) n FROM chain_boards WHERE remote_revision = '0'")).toBe(0);
  });

  it('a server naming a row of another table (collection, request) or an unknown row changes nothing and surfaces as an error', async () => {
    const { ids, coll } = await ready();
    for (const [table, rowId] of [['collection', coll], ['globals', 'zzz'], ['chain_board', '99999999-9999-4999-8999-999999999999']] as const) {
      dev.eng.__syncTest.pushRetry.clear();
      srv.pushHook = () => limitRes(table, rowId);
      await dev.eng.__syncTest.runPushOnce();
      expect(dev.eng.__syncTest.status().state).toBe('error');
    }
    expect(dirtyBoards(dev)).toBe(3);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM collections WHERE dirty = 1')).toBe(1);
    expect(ids).toHaveLength(3);
  });

  // The client trusts the server to name a row of THIS push. A dirty board of another workspace
  // must not be touched by it (it would lose its server link: remote_revision reset to 0).
  // Round 3 #4 (was a defect): parkDoc is scoped to the pushing workspace.
  it('a server naming a dirty board of ANOTHER workspace does not park that board', async () => {
    const { ids } = await ready();
    mkWs(dev, WS2);
    const other = dev.q.createChain({ workspaceId: WS2, name: 'O', board: board() }).id as string;
    dev.raw.prepare(`UPDATE chain_boards SET remote_revision = '9' WHERE id = ?`).run(other);
    srv.pushHook = () => limitRes('chain_board', other);
    await dev.eng.__syncTest.pushWorkspace(WS).catch(() => undefined);
    const o = dev.raw.prepare('SELECT dirty, remote_revision r FROM chain_boards WHERE id = ?').get(other)!;
    expect(o).toEqual({ dirty: 1, r: '9' });
    expect(ids).toHaveLength(3);
  });

  it('other 400s (VALIDATION_ERROR) still park the workspace and surface', async () => {
    await ready();
    srv.pushHook = () => Response.json({ error: { code: 'VALIDATION_ERROR', message: 'bad' } }, { status: 400 });
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.eng.__syncTest.status().state).toBe('error');
    expect(dev.eng.__syncTest.pushRetry.get(WS)?.parked).toBe(true);
  });

  it('a server that refuses every board in turn: bounded by the number of dirty boards, nothing deleted, workspace ends synced', async () => {
    mkWs(dev);
    await dev.eng.__syncTest.pullWorkspace(WS);
    for (let i = 0; i < 12; i++) dev.q.createChain({ workspaceId: WS, name: `B${i}`, board: board() });
    srv.pushHook = (b) => {
      const c = b.changes.find((x) => x.table === 'chain_board');
      return c ? limitRes('chain_board', c.rowId) : null;
    };
    await dev.eng.__syncTest.runPushOnce();
    expect(srv.pushes.length).toBeLessThanOrEqual(13);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards WHERE deleted_at IS NULL')).toBe(12);
    expect(dev.eng.__syncTest.status().state).toBe('synced');
  });
});

import { ChainBoardData, ChainBoardWire, CollectionMocks } from '@volt/shared';

describe('(b) legacy repair end to end', () => {
  const REQ = 'req-1';
  const damaged = () => ({
    id: 'chain-aaa',
    workspaceId: WS,
    name: 42, // numeric name
    updatedAt: 1000,
    board: {
      nodes: [
        { id: 'n1', requestId: REQ, x: null, y: NaN, extracts: undefined }, // null/NaN coords, missing extracts
        { requestId: REQ, x: '120.5', y: '7' }, // no id, numeric strings
        { id: 'n3', requestId: REQ, x: 1, y: 2, extracts: [{ path: '$.a', variable: 'v' }, { path: 5 }], // extract without id, one unreadable
          overrides: { headers: [{ key: 'a', value: 1, enabled: 'yes' }, 'junk'], queryParams: [{ id: 'q', key: 'k', value: 'v' }], body: { type: 'raw', content: 'x' } } },
        { id: 'n4', x: 1, y: 1, extracts: [] }, // no request: left out
        { id: 'n5', requestId: REQ, x: 3, y: 3, extracts: [], overrides: { body: { content: 'no type' } } }, // body without type
      ],
      edges: [
        { source: 'n1', target: 'n3' }, // no id
        { id: 'e2', source: 'n3', target: 'n4' }, // to the dropped node
        { id: 'e3', source: 'n1', target: 'ghost' },
      ],
      stopOnFailure: 'false',
      // failOnHttpError missing
    },
  });

  it('a board with every kind of damage is imported repaired, passes the shared schema, syncs, and is counted once as incomplete', async () => {
    mkWs(dev);
    await dev.eng.__syncTest.pullWorkspace(WS);
    const r = await dev.q.importLegacyChainBoards([damaged()]);
    expect(r.imported).toBe(1);
    expect(r.skipped).toBe(0);
    expect(r.incomplete).toBe(1);
    const row = dev.raw.prepare('SELECT id, name, board, dirty, node_count FROM chain_boards').get()!;
    expect(row.name).toBe('42');
    const parsed = ChainBoardData.safeParse(JSON.parse(row.board as string));
    expect(parsed.success).toBe(true);
    const b = JSON.parse(row.board as string);
    expect(b.nodes.map((n: { x: number }) => typeof n.x)).toEqual(['number', 'number', 'number', 'number']);
    expect(b.stopOnFailure).toBe(false);
    expect(b.failOnHttpError).toBe(true);
    expect(b.edges).toHaveLength(1);
    expect(row.dirty).toBe(1);
    await dev.eng.__syncTest.runPushOnce();
    const sent = srv.get('chain_board', row.id as string)!;
    expect(ChainBoardWire.safeParse(sent.data).success).toBe(true);
  });

  it('count: damage-free boards 0, an unreadable entry 1, an orphan (deleted workspace) not counted, a re-import of the same boards counts nothing', async () => {
    mkWs(dev);
    const ok = { id: 'chain-ok', workspaceId: WS, name: 'ok', updatedAt: 5, board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } };
    const orphan = { ...damaged(), id: 'chain-orphan', workspaceId: '99999999-9999-4999-8999-999999999999' };
    const notBoard = { id: 'chain-x', workspaceId: WS, name: 'x', updatedAt: 6, board: 'nope' };
    const r = await dev.q.importLegacyChainBoards([ok, orphan, notBoard, damaged()]);
    expect({ imported: r.imported, skipped: r.skipped, incomplete: r.incomplete }).toEqual({ imported: 2, skipped: 2, incomplete: 2 });
    const r2 = await dev.q.importLegacyChainBoards([ok, orphan, notBoard, damaged()]);
    expect(r2.incomplete).toBe(0); // entries handed over before (updatedAt <= flag) are not re-counted
    expect(r2.imported).toBe(0);
  });
});

describe('(c) mocks: the user\'s own unpushed edits win on the same id', () => {
  const colWire = (id: string, mocks: unknown[], name = 'C') => ({ id, parentId: null, name, description: '', sortOrder: 0, variables: [], auth: { type: 'inherit' }, headers: [], mocks });
  const mockOf = (d: Dev, cid: string, id: string) => (JSON.parse(colRow(d, cid).mocks) as Array<{ id: string; status: number }>).find((m) => m.id === id);

  it('backfill: dirty row with the user\'s own edit keeps the local mock, adds the server\'s others, records no conflict, pushes the union', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('same', { status: 418 }), mockDef('mine')]);
    // the collection is known to the server already (acked earlier), with other mocks
    srv.put('collection', cid, colWire(cid, [mockDef('same', { status: 200 }), mockDef('theirs')]));
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = '1' WHERE id = ?`).run(WS);
    dev.raw.prepare(`UPDATE collections SET remote_revision = '1' WHERE id = ?`).run(cid);
    await dev.eng.__syncTest.pullWorkspace(WS); // incremental (since=1): nothing new; backfill since=0 follows
    expect(mockOf(dev, cid, 'same')!.status).toBe(418);
    expect(localMocks(dev, cid).sort()).toEqual(['mine', 'same', 'theirs']);
    expect(conflictRows(dev)).toEqual([]);
    expect(colRow(dev, cid).dirty).toBe(1);
    await dev.eng.__syncTest.runPushOnce();
    expect(srvMocks(cid).sort()).toEqual(['mine', 'same', 'theirs']);
    expect((srv.get('collection', cid)!.data!.mocks as Array<{ id: string; status: number }>).find((m) => m.id === 'same')!.status).toBe(418);
  });

  it('a pure union (clean row, local-only mocks) records nothing', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('mine')]);
    await dev.eng.__syncTest.runPushOnce(); // acked without mocks (R1 window), clean
    srv.put('collection', cid, colWire(cid, [mockDef('theirs')]));
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(localMocks(dev, cid).sort()).toEqual(['mine', 'theirs']);
    expect(conflictRows(dev)).toEqual([]);
  });

  it('regular pull of a dirty collection row: the collection conflict is recorded, local mocks kept, restoring it loses and duplicates no mock', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, [mockDef('same', { status: 418 }), mockDef('mine')]);
    await dev.eng.__syncTest.runPushOnce();
    await dev.eng.__syncTest.pullWorkspace(WS);
    await dev.eng.__syncTest.runPushOnce(); // fully synced, backfill done
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM collections WHERE dirty = 1')).toBe(0);
    // user edits locally (dirty), a teammate renames the folder and changes mocks
    dev.q.updateCollection(cid, { name: 'Local name', mocks: [mockDef('same', { status: 418 }), mockDef('mine'), mockDef('mine2')] });
    srv.put('collection', cid, colWire(cid, [mockDef('same', { status: 200 }), mockDef('theirs')], 'Their name'));
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = ? WHERE id = ?`).run(String(srv.rev - 1), WS);
    await dev.eng.__syncTest.pullWorkspace(WS);
    const conf = dev.raw.prepare('SELECT id, previous_state ps FROM conflict_log WHERE "table" = \'collection\'').all();
    expect(conf).toHaveLength(1);
    expect(mockOf(dev, cid, 'same')!.status).toBe(418);
    expect(localMocks(dev, cid).sort()).toEqual(['mine', 'mine2', 'same', 'theirs']);
    // the previous state keeps the user's list, so restoring it brings back exactly those mocks
    const prev = JSON.parse(conf[0]!.ps as string) as { name: string; mocks?: Array<{ id: string }> };
    expect(prev.name).toBe('Local name');
    dev.q.updateCollection(cid, { name: prev.name, ...(prev.mocks ? { mocks: prev.mocks } : {}) });
    const ids = localMocks(dev, cid);
    expect(new Set(ids).size).toBe(ids.length); // no duplicates
    for (const need of ['same', 'mine', 'mine2']) expect(ids).toContain(need);
  });

  it('a union over the caps keeps the local list and never wedges sync', async () => {
    mkWs(dev);
    const cid = collWithMocks(dev, CAP(60));
    srv.put('collection', cid, colWire(cid, Array.from({ length: 60 }, (_, i) => mockDef(`srv${i}`))));
    dev.raw.prepare(`UPDATE workspaces SET remote_revision = '1' WHERE id = ?`).run(WS);
    dev.raw.prepare(`UPDATE collections SET remote_revision = '1' WHERE id = ?`).run(cid);
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(localMocks(dev, cid)).toHaveLength(60); // 120 would exceed the 100 cap
    expect(CollectionMocks.safeParse(JSON.parse(colRow(dev, cid).mocks)).success).toBe(true);
    await dev.eng.__syncTest.runPushOnce();
    await dev.eng.__syncTest.runPushOnce();
    expect(dev.eng.__syncTest.status().state).toBe('synced');
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM collections WHERE dirty = 1')).toBe(0);
  });
});

import { ChainBoardShape } from '@volt/shared';
import { canonicalPulledBoardJson } from '../db/chain-boards';

describe('pull apply: canonicalPulledBoardJson equals the schema parse', () => {
  // small seeded PRNG so a failure is reproducible
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pickOne = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const shuffle = <T extends Record<string, unknown>>(o: T): T => {
    const e = Object.entries(o);
    for (let i = e.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [e[i], e[j]] = [e[j]!, e[i]!];
    }
    return Object.fromEntries(e) as T;
  };
  const junk = () => (rnd() < 0.4 ? { zzz: 1, '': 2, 'ünï': { a: 1 } } : {});
  const str = () => pickOne(['', 'a', 'héllo \u{1F600}', 'line\nbreak', '\u2028', 'x'.repeat(50), '{"a":1}']);
  const row = () => shuffle({ id: str() || 'r', key: str(), value: str(), ...(rnd() < 0.5 ? { enabled: rnd() < 0.5 } : {}), ...(rnd() < 0.3 ? { description: str() } : {}), ...(rnd() < 0.3 ? { kind: pickOne(['text', 'file']) } : {}), ...junk() });
  const deep = (d: number): unknown => (d === 0 ? str() : { b: [deep(d - 1), { c: deep(d - 1) }], a: d });
  const node = (i: number) =>
    shuffle({
      id: `n${i}`, requestId: `r${i}`, x: pickOne([0, -0, 1.5, 1e21, -3, 1e-7, 123456789.125]), y: pickOne([0, 2, -2.25]),
      extracts: Array.from({ length: Math.floor(rnd() * 3) }, () => shuffle({ id: str() || 'e', path: str(), variable: str(), ...junk() })),
      ...(rnd() < 0.6 ? { overrides: shuffle({ ...(rnd() < 0.6 ? { queryParams: [row(), row()] } : {}), ...(rnd() < 0.6 ? { headers: [row()] } : {}), ...(rnd() < 0.6 ? { body: shuffle({ type: 'raw', content: str(), nested: deep(4), ...junk() }) } : {}), ...junk() }) } : {}),
      ...junk(),
    });
  const mkBoard = (n: number) => {
    const b: Record<string, unknown> = { nodes: Array.from({ length: n }, (_, i) => node(i)), edges: Array.from({ length: Math.min(n, 3) }, (_, i) => shuffle({ id: `e${i}`, source: 'n0', target: 'n1', ...junk() })), ...junk() };
    if (rnd() < 0.6) b.stopOnFailure = rnd() < 0.5;
    if (rnd() < 0.6) b.failOnHttpError = rnd() < 0.5;
    return shuffle(b);
  };

  it('byte-identical for 2,000 adversarial valid boards (unknown keys, missing flags, key order, unicode, deep overrides)', () => {
    let checked = 0;
    for (let i = 0; i < 2000; i++) {
      const b = mkBoard(1 + Math.floor(rnd() * 5));
      const viaWire = JSON.parse(JSON.stringify(b)) as unknown; // what arrives over the wire / jsonb
      const parsed = ChainBoardShape.safeParse(viaWire);
      if (!parsed.success) continue;
      expect(canonicalPulledBoardJson(viaWire)).toBe(JSON.stringify(parsed.data));
      checked++;
    }
    expect(checked).toBeGreaterThan(1500);
  });

  it('boards the schema would reject: what the plain reorder does with them (never throws; null or pass-through)', () => {
    const bad: unknown[] = [
      { nodes: [{ id: 'a', requestId: 'r', x: 'str', y: 0, extracts: [] }], edges: [] },
      { nodes: [{ id: 'a', requestId: 'r', x: 0, y: 0 }], edges: [] }, // missing extracts
      { nodes: [], edges: [{ id: 'e' }] },
      { nodes: 'x', edges: [] },
      { nodes: [null], edges: [] },
      { nodes: [], edges: 5 },
      { nodes: [{ id: 'a', requestId: 'r', x: 0, y: 0, extracts: [], overrides: { headers: 'no' } }], edges: [] },
    ];
    const out = bad.map((b) => {
      const res = canonicalPulledBoardJson(b);
      return { schemaOk: ChainBoardShape.safeParse(b).success, canonical: res === null ? 'null' : 'stored' };
    });
    // Documented outcome: structurally broken -> null (stored as sent by the caller); field-level violations pass through.
    expect(out.every((o) => o.schemaOk === false)).toBe(true);
    expect(out.map((o) => o.canonical)).toEqual(['stored', 'null', 'stored', 'null', 'null', 'null', 'null']);
  });

  it('apply time of 200 boards x 300 nodes in one pull (real SQLite, one transaction)', async () => {
    mkWs(dev);
    await dev.eng.__syncTest.pullWorkspace(WS);
    const many = Array.from({ length: 200 }, (_, i) => {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      return { id, board: { ...mkBoard(300), nodes: Array.from({ length: 300 }, (_, k) => ({ id: `n${k}`, requestId: `r${k}`, x: k, y: i, extracts: [{ id: 'e', path: '$.a', variable: 'v' }] })) } };
    });
    for (const b of many) srv.put('chain_board', b.id, { id: b.id, name: `B${b.id.slice(-3)}`, board: { nodes: b.board.nodes, edges: [], stopOnFailure: true, failOnHttpError: true } });
    // Apply time of the regular changes only (the engine pull also does the JSON parse of the response).
    const t0 = performance.now();
    await dev.eng.__syncTest.pullWorkspace(WS);
    const total = performance.now() - t0;
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(200);
    process.stdout.write(`[F3-r2 apply] pull of 200 boards x 300 nodes end to end (fetch fake + parse + apply + backfill): ${total.toFixed(0)} ms\n`);
    expect(total).toBeLessThan(2000);
  });

  it('apply loop alone: applyPulledChange x 200 boards x 300 nodes (the engine loop), measured', () => {
    mkWs(dev);
    const changes = Array.from({ length: 200 }, (_, i) => {
      const id = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const nodes = Array.from({ length: 300 }, (_, k) => ({ y: i, x: k, id: `n${k}`, requestId: `r${k}`, extracts: [{ variable: 'v', id: 'e', path: '$.a' }] }));
      return { op: 'upsert' as const, table: 'chain_board' as const, rowId: id, revision: String(i + 1), data: { id, name: `B${i}`, board: { failOnHttpError: true, stopOnFailure: true, edges: [], nodes } } };
    });
    let longest = 0;
    const t0 = performance.now();
    for (const c of changes) {
      const t = performance.now();
      dev.q.applyPulledChange(WS, c);
      longest = Math.max(longest, performance.now() - t);
    }
    const total = performance.now() - t0;
    process.stdout.write(`[F3-r2 apply] applyPulledChange loop, 200 boards x 300 nodes: ${total.toFixed(0)} ms total, longest single ${longest.toFixed(1)} ms\n`);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(200);
    expect(total).toBeLessThan(1000);
  });
});

describe('large workspace, real stack: 5,000 requests + 130 collections x 40 mocks (1 KB) + 200 boards x 300 nodes, first join (one since=0 pull)', () => {
  it('applies everything; reports peak heap/rss growth and the longest event-loop block', async () => {
    const uuid = (p: number, i: number) => `${String(p).padStart(8, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const kb = 'x'.repeat(1000);
    for (let c = 0; c < 130; c++) {
      const id = uuid(1, c);
      srv.put('collection', id, { id, parentId: null, name: `C${c}`, description: '', sortOrder: c, variables: [], auth: { type: 'inherit' }, headers: [],
        mocks: Array.from({ length: 40 }, (_, m) => mockDef(`m${c}-${m}`, { body: kb })) });
    }
    for (let r = 0; r < 5000; r++) {
      const id = uuid(2, r);
      srv.put('request', id, { id, collectionId: uuid(1, r % 130), name: `R${r}`, method: 'GET', url: `https://x/${r}`, headers: [{ key: 'a', value: 'b', enabled: true }], queryParams: [], pathVariables: [], bodyType: 'none', body: { type: 'none' }, auth: { type: 'inherit' }, preRequestScript: '', postResponseScript: '', description: '', examples: [], sortOrder: r });
    }
    for (let b = 0; b < 200; b++) {
      const id = uuid(3, b);
      srv.put('chain_board', id, { id, name: `B${b}`, board: { nodes: Array.from({ length: 300 }, (_, k) => ({ id: `n${k}`, requestId: uuid(2, k), x: k, y: b, extracts: [] })), edges: [], stopOnFailure: true, failOnHttpError: true } });
    }
    srv.put('globals', WS, { id: WS, variables: [{ key: 'g', value: '1', enabled: true }] });
    // Build the response up front so the measured window is the client's work.
    const baseFetch = srv.fetch;
    const cache = new Map<string, string>();
    h.fetch = async (p, init) => {
      if (p.startsWith('/api/sync/pull')) {
        if (!cache.has(p)) cache.set(p, await (await baseFetch(p, init)).text());
        return new Response(cache.get(p)!, { headers: { 'content-type': 'application/json' } });
      }
      return baseFetch(p, init);
    };
    await h.fetch(`/api/sync/pull?workspaceId=${WS}&since=0&tables=collection,request,environment,globals,chain_board`);
    let pullsInWindow = 0;
    const primed = h.fetch;
    h.fetch = async (p, init) => {
      if (p.startsWith('/api/sync/pull') && p.includes(`workspaceId=${WS}`)) pullsInWindow++;
      return primed(p, init);
    };
    let last = performance.now();
    let maxGap = 0;
    const ticker = setInterval(() => {
      const n = performance.now();
      maxGap = Math.max(maxGap, n - last);
      last = n;
    }, 1);
    const base = process.memoryUsage();
    let peakHeap = base.heapUsed;
    let peakRss = base.rss;
    last = performance.now();
    const t0 = performance.now();
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    const wall = performance.now() - t0;
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakRss = Math.max(peakRss, m.rss);
    await new Promise((r) => setTimeout(r, 30));
    clearInterval(ticker);
    process.stdout.write(`[F3-r2 large real] join pull wall=${wall.toFixed(0)} ms, longest event-loop gap=${maxGap.toFixed(0)} ms, heap +${((peakHeap - base.heapUsed) / 1048576).toFixed(0)} MB, rss +${((peakRss - base.rss) / 1048576).toFixed(0)} MB\n`);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM api_requests')).toBe(5000);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM chain_boards')).toBe(200);
    expect(rowCount(dev, "SELECT COUNT(*) n FROM collections WHERE mocks <> '[]'")).toBe(130);
    expect(pullsInWindow).toBe(1); // the join is one request
  });
});

describe('large workspace, real stack, F2 baseline: 5,000 requests + 130 collections only (no mocks, boards, globals), first join', () => {
  it('applies everything; reports peak heap/rss growth and the longest event-loop block', async () => {
    const uuid = (p: number, i: number) => `${String(p).padStart(8, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`;
    for (let c = 0; c < 130; c++) {
      const id = uuid(1, c);
      srv.put('collection', id, { id, parentId: null, name: `C${c}`, description: '', sortOrder: c, variables: [], auth: { type: 'inherit' }, headers: [],
        mocks: [] });
    }
    for (let r = 0; r < 5000; r++) {
      const id = uuid(2, r);
      srv.put('request', id, { id, collectionId: uuid(1, r % 130), name: `R${r}`, method: 'GET', url: `https://x/${r}`, headers: [{ key: 'a', value: 'b', enabled: true }], queryParams: [], pathVariables: [], bodyType: 'none', body: { type: 'none' }, auth: { type: 'inherit' }, preRequestScript: '', postResponseScript: '', description: '', examples: [], sortOrder: r });
    }
    for (let b = 0; b < 0; b++) {
      const id = uuid(3, b);
      srv.put('chain_board', id, { id, name: `B${b}`, board: { nodes: Array.from({ length: 300 }, (_, k) => ({ id: `n${k}`, requestId: uuid(2, k), x: k, y: b, extracts: [] })), edges: [], stopOnFailure: true, failOnHttpError: true } });
    }
    // Build the response up front so the measured window is the client's work.
    const baseFetch = srv.fetch;
    const cache = new Map<string, string>();
    h.fetch = async (p, init) => {
      if (p.startsWith('/api/sync/pull')) {
        if (!cache.has(p)) cache.set(p, await (await baseFetch(p, init)).text());
        return new Response(cache.get(p)!, { headers: { 'content-type': 'application/json' } });
      }
      return baseFetch(p, init);
    };
    await h.fetch(`/api/sync/pull?workspaceId=${WS}&since=0&tables=collection,request,environment,globals,chain_board`);
    let pullsInWindow = 0;
    const primed = h.fetch;
    h.fetch = async (p, init) => {
      if (p.startsWith('/api/sync/pull') && p.includes(`workspaceId=${WS}`)) pullsInWindow++;
      return primed(p, init);
    };
    let last = performance.now();
    let maxGap = 0;
    const ticker = setInterval(() => {
      const n = performance.now();
      maxGap = Math.max(maxGap, n - last);
      last = n;
    }, 1);
    const base = process.memoryUsage();
    let peakHeap = base.heapUsed;
    let peakRss = base.rss;
    last = performance.now();
    const t0 = performance.now();
    await dev.eng.__syncTest.refreshRemoteWorkspaces();
    const wall = performance.now() - t0;
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakRss = Math.max(peakRss, m.rss);
    await new Promise((r) => setTimeout(r, 30));
    clearInterval(ticker);
    process.stdout.write(`[F3-r2 large real, requests+collections only] join pull wall=${wall.toFixed(0)} ms, longest event-loop gap=${maxGap.toFixed(0)} ms, heap +${((peakHeap - base.heapUsed) / 1048576).toFixed(0)} MB, rss +${((peakRss - base.rss) / 1048576).toFixed(0)} MB\n`);
    expect(rowCount(dev, 'SELECT COUNT(*) n FROM api_requests')).toBe(5000);
    
    
    expect(pullsInWindow).toBe(1); // the join is one request
  });
});
