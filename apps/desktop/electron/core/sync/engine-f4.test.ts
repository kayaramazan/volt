// F4-02/F4-03/F4-04 on the REAL stack (engine.ts + queries.ts + migrations on
// node:sqlite, fake backend with revisions; engine-real.harness.ts).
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
  currentUser: () => ({ id: h.user, name: 'Me', email: 'me@x' }),
  getApiBase: () => 'http://127.0.0.1:1',
}));

const WS = '11111111-1111-4111-8111-111111111111';
const AYSE = '33333333-3333-4333-8333-333333333333';

type Raw = {
  prepare(sql: string): { get(...a: unknown[]): Record<string, unknown> | undefined; all(...a: unknown[]): Array<Record<string, unknown>>; run(...a: unknown[]): unknown };
};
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
  dev.q.createWorkspace({ id: WS, name: 'W', localOnly: false });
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

/** What the renderer sends on Save: the full editable row. */
function save(id: string, over: Record<string, unknown>) {
  const r = dev.q.getRequest(id)!;
  return dev.q.updateRequest(id, {
    name: r.name,
    method: r.method,
    url: r.url,
    headers: r.headers,
    queryParams: r.queryParams,
    pathVariables: r.pathVariables,
    bodyType: r.bodyType,
    body: r.body,
    auth: r.auth,
    preRequestScript: r.preRequestScript,
    postResponseScript: r.postResponseScript,
    description: r.description,
    ...over,
  });
}

/** A synced request (pushed once, clean). */
async function syncedRequest(): Promise<string> {
  const r = dev.q.createRequest({ workspaceId: WS, collectionId: null, name: 'Get user', method: 'GET', url: 'https://api.test/base' })!;
  await dev.eng.__syncTest.pushWorkspace(WS);
  expect(rowOf(r.id).dirty).toBe(0);
  return r.id as string;
}

/** The teammate's push: the server row changes (with updatedBy as a new backend sends it). */
function teammateEdits(id: string, over: Record<string, unknown>) {
  const cur = srv.get('request', id)!.data!;
  srv.put('request', id, { ...cur, ...over }, 'upsert', {
    updatedBy: { id: AYSE, name: 'Ayse' },
    updatedAt: '2026-12-03T10:00:00.000Z',
  });
}

const rowOf = (id: string) =>
  dev.raw.prepare('SELECT * FROM api_requests WHERE id = ?').get(id) as Record<string, unknown> & { dirty: number; dirty_fields: string | null };
const conflicts = () => dev.raw.prepare('SELECT * FROM conflict_log').all();
const events = (type: string) => h.events.filter((e) => e.type === type);
const srvData = (id: string) => srv.get('request', id)!.data!;

describe('F4-04 field-level merge during the 409 pull', () => {
  it('DM1: an edit made while a push is in flight rebases dirty_fields; a teammate’s later change to the pushed group is taken', async () => {
    const id = await syncedRequest();
    save(id, { url: 'https://api.test/a1' }); // edit A
    const headersB = [{ key: 'X-Mine', value: '1', enabled: true }];
    let duringPush = true;
    h.fetch = async (p, init) => {
      if (duringPush && p.includes('/sync/push')) {
        duringPush = false;
        await new Promise((r) => setTimeout(r, 3)); // a later updatedAt
        save(id, { headers: headersB }); // edit B before the ack
      }
      return srv.fetch(p, init);
    };
    await dev.eng.__syncTest.pushWorkspace(WS); // A pushed; B arrives mid-push
    h.fetch = srv.fetch;
    expect(rowOf(id).dirty).toBe(1);
    expect(Object.keys(JSON.parse(rowOf(id).dirty_fields!))).toEqual(['headers']); // A left the list

    teammateEdits(id, { url: 'https://api.test/teammate' }); // the teammate changes A again
    await dev.eng.__syncTest.pushWorkspace(WS); // 409 -> pull (merge) -> push

    expect(srvData(id).url).toBe('https://api.test/teammate');
    expect(srvData(id).headers).toEqual(headersB);
    expect(rowOf(id).url).toBe('https://api.test/teammate');
    expect(JSON.parse(rowOf(id).headers as string)).toEqual(headersB);
    expect(conflicts()).toHaveLength(0);
    expect(events('sync:conflictDetected')).toHaveLength(0);
  });

  it('different groups: both edits survive on the server and here; no conflict record; one Merged event', async () => {
    const id = await syncedRequest();
    teammateEdits(id, { headers: [{ key: 'X-Team', value: '1', enabled: true }] });
    save(id, { url: 'https://api.test/mine' });
    expect(Object.keys(JSON.parse(rowOf(id).dirty_fields!))).toEqual(['address']);

    await dev.eng.__syncTest.pushWorkspace(WS); // 409 -> pull (merge) -> push again

    expect(srvData(id).url).toBe('https://api.test/mine');
    expect(srvData(id).headers).toEqual([{ key: 'X-Team', value: '1', enabled: true }]);
    const local = rowOf(id);
    expect(local.url).toBe('https://api.test/mine');
    expect(JSON.parse(local.headers as string)).toEqual([{ key: 'X-Team', value: '1', enabled: true }]);
    expect(local.dirty).toBe(0);
    expect(local.dirty_fields).toBeNull(); // cleared with dirty on the ack
    expect(conflicts()).toHaveLength(0);
    const merged = events('sync:merged');
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ workspaceId: WS, count: 1, requestId: id, requestName: 'Get user', byName: 'Ayse' });
    expect(events('sync:conflictDetected')).toHaveLength(0);
  });

  it('same group: the later push (mine) wins; the teammate’s value goes to the conflict list with their name', async () => {
    const id = await syncedRequest();
    teammateEdits(id, { url: 'https://api.test/theirs' });
    save(id, { url: 'https://api.test/mine' });

    await dev.eng.__syncTest.pushWorkspace(WS);

    expect(srvData(id).url).toBe('https://api.test/mine');
    const rows = conflicts();
    expect(rows).toHaveLength(1);
    const prev = JSON.parse(rows[0]!.previous_state as string);
    expect(prev).toMatchObject({ url: 'https://api.test/theirs', _replaced: ['address'], _label: 'Get user' });
    expect(prev.name).toBeUndefined(); // "Restore" brings back only the replaced group
    expect(rows[0]!.overwritten_by_name).toBe('Ayse');
    expect(rows[0]!.overwritten_by_user_id).toBe(AYSE);
    expect(events('sync:conflictDetected')[0]).toMatchObject({ overwrittenByName: 'Ayse' });
    expect(events('sync:merged')).toHaveLength(0); // nothing of theirs was taken
  });

  it('"Restore theirs" from the record re-applies only the overlapping group and keeps my other edits', async () => {
    const id = await syncedRequest();
    teammateEdits(id, { url: 'https://api.test/theirs' });
    save(id, { url: 'https://api.test/mine', name: 'Renamed by me' });
    await dev.eng.__syncTest.pushWorkspace(WS);
    const prev = JSON.parse(conflicts()[0]!.previous_state as string);
    dev.q.updateRequest(id, prev); // what conflict:restore does
    expect(rowOf(id).url).toBe('https://api.test/theirs');
    expect(rowOf(id).name).toBe('Renamed by me');
  });

  it('dirty_fields NULL (a move, or an old dirty row) keeps today’s behaviour: theirs applied, mine in the conflict list', async () => {
    const id = await syncedRequest();
    teammateEdits(id, { headers: [{ key: 'X-Team', value: '1', enabled: true }] });
    save(id, { url: 'https://api.test/mine', sortOrder: 9 }); // a move: whole row
    expect(rowOf(id).dirty_fields).toBeNull();

    await dev.eng.__syncTest.pushWorkspace(WS);

    expect(rowOf(id).url).toBe('https://api.test/base');
    expect(srvData(id).url).toBe('https://api.test/base');
    expect(conflicts()).toHaveLength(1);
    expect(JSON.parse(conflicts()[0]!.previous_state as string).url).toBe('https://api.test/mine');
  });

  it('a remote delete onto a dirty row keeps today’s behaviour', async () => {
    const id = await syncedRequest();
    srv.put('request', id, {}, 'delete');
    save(id, { url: 'https://api.test/mine' });
    await dev.eng.__syncTest.pushWorkspace(WS);
    expect(rowOf(id).deleted_at).not.toBeNull();
    expect(conflicts()).toHaveLength(1);
  });

  it('viewer workspace: no merge (its rows can never push), the pull does not trip the read-only trigger', async () => {
    const id = await syncedRequest();
    save(id, { url: 'https://api.test/mine' });
    dev.raw.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(WS);
    teammateEdits(id, { headers: [{ key: 'X-Team', value: '1', enabled: true }] });
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(rowOf(id).dirty).toBe(0);
    expect(JSON.parse(rowOf(id).headers as string)).toEqual([{ key: 'X-Team', value: '1', enabled: true }]);
    expect(conflicts()).toHaveLength(1);
  });

  it('an old server (no updatedBy in rows) still merges; the name falls back to "A teammate"', async () => {
    const id = await syncedRequest();
    const cur = srvData(id);
    srv.put('request', id, { ...cur, url: 'https://api.test/theirs' });
    save(id, { url: 'https://api.test/mine' });
    await dev.eng.__syncTest.pushWorkspace(WS);
    expect(srvData(id).url).toBe('https://api.test/mine');
    expect(conflicts()[0]!.overwritten_by_name).toBe('A teammate');
  });

  it('single-field edit without a teammate change: same result as before (one push, no merge, no record)', async () => {
    const id = await syncedRequest();
    save(id, { url: 'https://api.test/mine' });
    const pushesBefore = srv.pushes.length;
    await dev.eng.__syncTest.pushWorkspace(WS);
    expect(srv.pushes.length - pushesBefore).toBe(1);
    expect(srvData(id).url).toBe('https://api.test/mine');
    expect(conflicts()).toHaveLength(0);
    expect(events('sync:merged')).toHaveLength(0);
  });
});

describe('F4-02 "Last edited by" from the normal pull', () => {
  it('stores updatedBy / name / time from pulled rows (requests and folders); our own push ack makes it "me"', async () => {
    const id = await syncedRequest();
    expect(rowOf(id).updated_by).toBe('u1'); // own push ack
    teammateEdits(id, { name: 'Theirs' });
    const c = dev.q.createCollection({ workspaceId: WS, parentId: null, name: 'F' })!;
    await dev.eng.__syncTest.pushWorkspace(WS);
    srv.put('collection', c.id as string, { ...srv.get('collection', c.id as string)!.data, name: 'F2' }, 'upsert', {
      updatedBy: { id: AYSE, name: 'Ayse' },
      updatedAt: '2023-11-14T22:13:20.000Z',
    });
    await dev.eng.__syncTest.pullWorkspace(WS);
    const r = dev.q.getRequest(id)! as unknown as Record<string, unknown>;
    expect(r).toMatchObject({ updatedBy: AYSE, updatedByName: 'Ayse', editedAt: Date.parse('2026-12-03T10:00:00.000Z') });
    expect(r.dirtyFields).toBeUndefined(); // never sent to the renderer
    expect(dev.q.getCollection(c.id as string)).toMatchObject({ updatedBy: AYSE, updatedByName: 'Ayse', editedAt: 1_700_000_000_000 });
    // A deleted user (updatedBy null): no line.
    srv.put('request', id, { ...srvData(id), name: 'y' }, 'upsert', { updatedBy: null, updatedAt: '2026-12-03T11:00:00.000Z' });
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(rowOf(id).updated_by).toBeNull();
  });

  it('a pull from an old server (no fields): the editor is unknown, the line hides (no stale "you")', async () => {
    const id = await syncedRequest();
    srv.put('request', id, { ...srvData(id), name: 'x' });
    await dev.eng.__syncTest.pullWorkspace(WS);
    expect(rowOf(id).updated_by).toBeNull();
    expect(rowOf(id).edited_at).toBeNull();
  });
});

describe('F4-03 restore', () => {
  const restore = (asOf = '1') => dev.eng.restoreFromHistory({ workspaceId: WS, table: 'request', rowId: '44444444-4444-4444-8444-444444444444', asOf });

  it('viewer, plan read-only, signed out, local-only: refused before any request', async () => {
    const seen: string[] = [];
    h.fetch = async (p, init) => (seen.push(p), srv.fetch(p, init));
    dev.raw.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(WS);
    expect(await restore()).toEqual({ ok: false, code: 'VIEWER' });
    dev.raw.prepare(`UPDATE workspaces SET role = 'EDITOR', plan_read_only = 1 WHERE id = ?`).run(WS);
    expect(await restore()).toEqual({ ok: false, code: 'PLAN_READ_ONLY' });
    dev.raw.prepare(`UPDATE workspaces SET plan_read_only = 0 WHERE id = ?`).run(WS);
    h.token = null;
    expect(await restore()).toEqual({ ok: false, code: 'SIGNED_OUT' });
    h.token = 'tok';
    dev.raw.prepare(`UPDATE workspaces SET local_only = 1 WHERE id = ?`).run(WS);
    expect(await restore()).toEqual({ ok: false, code: 'UNSUPPORTED' });
    expect(seen).toEqual([]);
  });

  it('pushes own pending edits first, then restores, then pulls (in that order, under the lock)', async () => {
    const id = await syncedRequest();
    save(id, { description: 'pending' });
    const order: string[] = [];
    let restoreBody: unknown = null;
    h.fetch = async (p, init) => {
      const path = new URL(p, 'http://x').pathname;
      order.push(path);
      if (path === '/api/sync/history/restore') {
        restoreBody = JSON.parse(String(init?.body));
        srv.put('request', id, { ...srvData(id), url: 'https://api.test/restored' });
        return Response.json({ ok: true });
      }
      return srv.fetch(p, init);
    };
    const res = await dev.eng.restoreFromHistory({ workspaceId: WS, table: 'request', rowId: id, asOf: '1' });
    expect(res).toEqual({ ok: true });
    // (a one-off registry backfill pull may follow the pull on this fresh device)
    expect(order.slice(0, 3)).toEqual(['/api/sync/push', '/api/sync/history/restore', '/api/sync/pull']);
    // expectedRevision = the row version this device had right after its own push
    const pushedRev = srv.pushes.at(-1) && String(srv.rev - 1);
    expect(restoreBody).toEqual({ workspaceId: WS, table: 'request', rowId: id, asOf: '1', expectedRevision: pushedRev });
    expect(srvData(id).description).toBe('pending');
    expect(rowOf(id).url).toBe('https://api.test/restored');
  });

  it('server answers map to inline errors: 409, 402, 403 plan, 422, old server 404', async () => {
    const id = await syncedRequest();
    const answer = (status: number, code?: string) => {
      h.fetch = async (p, init) =>
        p.startsWith('/api/sync/history/restore')
          ? Response.json(code ? { error: { code, message: 'm' } } : {}, { status })
          : srv.fetch(p, init);
    };
    const run = () => dev.eng.restoreFromHistory({ workspaceId: WS, table: 'request', rowId: id, asOf: '1' });
    answer(409, 'HISTORY_STALE');
    expect(await run()).toMatchObject({ ok: false, code: 'CONFLICT' });
    answer(409, 'REVISION_CONFLICT'); // a teammate's push raced the restore (F4-review M1)
    expect(await run()).toMatchObject({ ok: false, code: 'CONFLICT' });
    answer(404, 'HISTORY_NOT_FOUND');
    expect(await run()).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    answer(402, 'PLAN_LIMIT_EXCEEDED');
    expect(await run()).toMatchObject({ ok: false, code: 'PLAN_LIMIT' });
    answer(403, 'PLAN_READ_ONLY');
    expect(await run()).toMatchObject({ ok: false, code: 'PLAN_READ_ONLY' });
    answer(403, 'TEAM_VIEWER_READ_ONLY');
    expect(await run()).toMatchObject({ ok: false, code: 'VIEWER' });
    answer(422, 'HISTORY_UNAVAILABLE');
    expect(await run()).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    answer(404);
    expect(await run()).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('backend unreachable: OFFLINE, nothing changed locally', async () => {
    const id = await syncedRequest();
    h.fetch = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    };
    expect(await dev.eng.restoreFromHistory({ workspaceId: WS, table: 'request', rowId: id, asOf: '1' })).toEqual({ ok: false, code: 'OFFLINE' });
    expect(rowOf(id).url).toBe('https://api.test/base');
  });
});
