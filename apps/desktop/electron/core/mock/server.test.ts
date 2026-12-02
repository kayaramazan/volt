// F3-03: the mock server serves only the active workspace's enabled routes,
// rebuilds its route table once per workspace switch (no timer), and its
// "N active mocks" count follows the same scope. Real HTTP server, real
// SQLite (node:sqlite) behind the queries the server uses.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CHAIN_BOARDS_DDL } from '../db/chain-boards';
import { WORKSPACE_GLOBALS_DDL } from '../db/globals';
import { applyMocksBackfill, invalidateMockRoutes, listEnabledMocks, mockRoutesVersion } from '../db/mocks-sync';
import { READ_ONLY_ERROR, migrateWorkspaceRole } from '../db/readonly';
import type { LocalSqlDb } from '../db/variable-local';

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => LocalSqlDb & { close(): void } }>('node:sqlite');

const h = vi.hoisted(() => ({
  db: null as unknown as LocalSqlDb,
  appState: {} as Record<string, string>,
  events: [] as Array<{ kind: string; activeMockCount?: number }>,
}));

// Vitest aliases node builtins to renderer stubs: hand the server the real http.
vi.mock('node:http', () => {
  const real = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:http');
  return { default: real, ...real };
});
vi.mock('../../../node_modules/.vite-electron-renderer/http.mjs', () => {
  const real = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule('node:http');
  return { default: real, ...real };
});
vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [{ webContents: { send: (_c: string, e: { kind: string }) => h.events.push(e) } }],
  },
}));
vi.mock('../db/queries', () => ({
  getState: (k: string) => h.appState[k] ?? null,
  setState: (k: string, v: string) => {
    h.appState[k] = v;
  },
  listEnabledMocks: (ws: string) => listEnabledMocks(h.db, ws),
  mockRoutesVersion: () => mockRoutesVersion(),
}));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const V = '33333333-3333-4333-8333-333333333333'; // viewer

const mock = (id: string, path: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  pathPattern: path,
  enabled: true,
  status: 200,
  headers: [],
  contentType: 'text/plain',
  body: id,
  delayMs: 0,
  ...extra,
});

let server: typeof import('./server');
const port = 20_000 + Math.floor(Math.random() * 30_000);

beforeAll(() => {
  h.db = new DatabaseSync(':memory:');
  h.db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'C',
      sort_order INTEGER NOT NULL DEFAULT 0, mocks TEXT NOT NULL DEFAULT '[]', dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0', deleted_at INTEGER, updated_at INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
    CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
      remote_revision TEXT NOT NULL DEFAULT '0');
  `);
  h.db.exec(WORKSPACE_GLOBALS_DDL);
  h.db.exec(CHAIN_BOARDS_DDL);
  migrateWorkspaceRole(h.db);
  h.db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'A'), (?, 'B'), (?, 'V')`).run(A, B, V);
  const add = h.db.prepare(`INSERT INTO collections (id, workspace_id, mocks) VALUES (?, ?, ?)`);
  add.run('a1', A, JSON.stringify([mock('a-on', '/a'), mock('a-off', '/a-off', { enabled: false })]));
  add.run('a2', A, JSON.stringify([mock('a-two', '/a2')]));
  add.run('b1', B, JSON.stringify([mock('b-on', '/b')]));
  add.run('v1', V, JSON.stringify([mock('v-on', '/v')]));
  h.db.prepare(`UPDATE workspaces SET role = 'VIEWER' WHERE id = ?`).run(V);
});
afterAll(() => (h.db as unknown as { close(): void }).close());

beforeEach(async () => {
  h.appState = {};
  h.events = [];
  vi.resetModules();
  server = await import('./server');
});
afterEach(async () => {
  await server.stopMockServer();
});

type Http = { get(url: string, opts: { agent: false }, cb: (res: NodeJS.ReadableStream & { statusCode?: number }) => void): { on(e: 'error', f: (err: Error) => void): void } };
const http = builtin<Http>('node:http');
// One connection per request (agent: false): each test starts and stops its own
// server on the same port, and a pooled keep-alive socket from the previous
// test's server would fail with "other side closed" under load.
const get = (path: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}${path}`, { agent: false }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        res.on('error', reject);
      })
      .on('error', reject);
  });

describe('mock server scope (F3-03)', () => {
  it('serves only the active workspace’s enabled routes; the count matches', async () => {
    expect(server.getMockStatus().activeMockCount).toBe(0); // no workspace named yet
    const st = server.setMockWorkspace(A);
    expect(st.activeMockCount).toBe(2);
    expect(server.__mockTest.routes().map((m) => m.id)).toEqual(['a-on', 'a-two']);
    expect((await server.startMockServer(port)).running).toBe(true);
    expect(await get('/a')).toEqual({ status: 200, body: 'a-on' });
    expect((await get('/a-off')).status).toBe(404); // disabled route
    expect((await get('/b')).status).toBe(404); // another workspace's route never goes live
  });

  it('switching workspace rebuilds the route table once and broadcasts the new count; requests do not rebuild', async () => {
    server.setMockWorkspace(A);
    expect(server.__mockTest.routeBuilds()).toBe(1);
    await server.startMockServer(port);
    await get('/a');
    await get('/a2');
    expect(server.__mockTest.routeBuilds()).toBe(1);

    h.events = [];
    expect(server.setMockWorkspace(B).activeMockCount).toBe(1);
    expect(server.__mockTest.routeBuilds()).toBe(2);
    expect(h.events).toEqual([expect.objectContaining({ kind: 'mock:status', activeMockCount: 1, running: true })]);
    expect(await get('/b')).toEqual({ status: 200, body: 'b-on' });
    expect((await get('/a')).status).toBe(404);
    // Same workspace again: nothing to do.
    server.setMockWorkspace(B);
    expect(server.__mockTest.routeBuilds()).toBe(2);
  });

  // In the app `updateCollection` (and every other collection write path in
  // queries.ts) calls invalidateMockRoutes(); here the edit is a raw UPDATE
  // followed by the same call. The pulled case goes through the real merge.
  const localEdit = (id: string, mocks: unknown[]) => {
    h.db.prepare(`UPDATE collections SET mocks = ? WHERE id = ?`).run(JSON.stringify(mocks), id);
    invalidateMockRoutes();
  };

  it('editing a mock in place (body, status, path) is served on the next request; nothing rebuilds without a write', async () => {
    h.db.prepare(`UPDATE collections SET mocks = ? WHERE id = 'b1'`).run(JSON.stringify([mock('b-on', '/b')]));
    invalidateMockRoutes();
    server.setMockWorkspace(B);
    await server.startMockServer(port);
    expect(await get('/b')).toEqual({ status: 200, body: 'b-on' });
    const builds = server.__mockTest.routeBuilds();
    await get('/b');
    expect(server.__mockTest.routeBuilds()).toBe(builds); // same count, same table
    localEdit('b1', [mock('b-on', '/b', { body: 'edited', status: 201 })]);
    expect(await get('/b')).toEqual({ status: 201, body: 'edited' });
    localEdit('b1', [mock('b-on', '/b-moved', { body: 'edited' })]);
    expect((await get('/b')).status).toBe(404);
    expect((await get('/b-moved')).body).toBe('edited');
    expect(server.__mockTest.routeBuilds()).toBe(builds + 2);
  });

  it('toggling `enabled` off answers 404 even when another route is toggled on (same count)', async () => {
    localEdit('b1', [mock('one', '/one'), mock('two', '/two', { enabled: false })]);
    server.setMockWorkspace(B);
    await server.startMockServer(port);
    expect((await get('/one')).status).toBe(200);
    expect(server.getMockStatus().activeMockCount).toBe(1);
    localEdit('b1', [mock('one', '/one', { enabled: false }), mock('two', '/two')]);
    expect((await get('/one')).status).toBe(404);
    expect(await get('/two')).toEqual({ status: 200, body: 'two' });
    expect(server.getMockStatus().activeMockCount).toBe(1);
  });

  it('a pulled change to an existing mock (one-off merge path) is served', async () => {
    localEdit('b1', [mock('b-on', '/b')]);
    server.setMockWorkspace(B);
    await server.startMockServer(port);
    expect((await get('/b')).body).toBe('b-on');
    applyMocksBackfill(h.db, B, [
      { op: 'upsert', table: 'collection', rowId: 'b1', data: { id: 'b1', mocks: [mock('b-on', '/b', { body: 'from-teammate' })] } },
    ]);
    expect(await get('/b')).toEqual({ status: 200, body: 'from-teammate' });
  });

  it('a viewer can start the server and is served its workspace’s routes, but cannot change mocks', async () => {
    server.setMockWorkspace(V);
    expect((await server.startMockServer(port)).running).toBe(true);
    expect(await get('/v')).toEqual({ status: 200, body: 'v-on' });
    expect(() =>
      h.db.prepare(`UPDATE collections SET mocks = '[]', dirty = 1 WHERE id = 'v1'`).run(),
    ).toThrow(READ_ONLY_ERROR);
  });

  it('port and autostart stay in local app_state', async () => {
    server.setMockWorkspace(A);
    await server.startMockServer(port);
    server.setAutostart(true);
    expect(h.appState).toEqual({ 'mock.port': String(port), 'mock.autostart': '1' });
  });
});

describe('F3 functional: scope edge cases', () => {
  it('before any workspace is reported (and after null or an unknown id) every request answers 404 JSON, the count is 0, and nothing crashes', async () => {
    expect((await server.startMockServer(port)).running).toBe(true);
    for (const path of ['/a', '/b', '/v', '/']) {
      const r = await get(path);
      expect(r.status).toBe(404);
      expect(JSON.parse(r.body)).toMatchObject({ error: 'No matching mock' });
    }
    expect(server.getMockStatus()).toMatchObject({ running: true, activeMockCount: 0 });
    server.setMockWorkspace(A);
    expect((await get('/a')).status).toBe(200);
    expect(server.setMockWorkspace(null).activeMockCount).toBe(0);
    expect((await get('/a')).status).toBe(404);
    expect(server.setMockWorkspace('99999999-9999-4999-8999-999999999999').activeMockCount).toBe(0);
    expect((await get('/a')).status).toBe(404);
    expect(server.getMockStatus().running).toBe(true); // still serving
  });

  it('a workspace removed while it is active (rows gone + invalidation) stops serving at once; an unrelated workspace is unaffected', async () => {
    h.db.prepare(`INSERT INTO workspaces (id, name) VALUES ('77777777-7777-4777-8777-777777777777', 'T')`).run();
    h.db.prepare(`INSERT INTO collections (id, workspace_id, mocks) VALUES ('t1', '77777777-7777-4777-8777-777777777777', ?)`).run(JSON.stringify([mock('t-on', '/t')]));
    invalidateMockRoutes();
    server.setMockWorkspace('77777777-7777-4777-8777-777777777777');
    await server.startMockServer(port);
    expect((await get('/t')).status).toBe(200);
    h.db.prepare(`DELETE FROM collections WHERE id = 't1'`).run();
    invalidateMockRoutes(); // deleteWorkspaceLocal does this
    expect((await get('/t')).status).toBe(404);
    expect(server.getMockStatus().activeMockCount).toBe(0);
    server.setMockWorkspace(A);
    expect((await get('/a')).status).toBe(200);
  });

  it('two workspaces holding the same path: only the active one answers, and switching flips the answer with one rebuild each', async () => {
    h.db.prepare(`INSERT INTO collections (id, workspace_id, mocks) VALUES ('ax', ?, ?), ('bx', ?, ?)`).run(
      A,
      JSON.stringify([mock('ax', '/same', { body: 'from-A' })]),
      B,
      JSON.stringify([mock('bx', '/same', { body: 'from-B' })]),
    );
    invalidateMockRoutes();
    await server.startMockServer(port);
    server.setMockWorkspace(A);
    expect((await get('/same')).body).toBe('from-A');
    server.setMockWorkspace(B);
    expect((await get('/same')).body).toBe('from-B');
    server.setMockWorkspace(A);
    expect((await get('/same')).body).toBe('from-A');
    expect(server.__mockTest.routeBuilds()).toBe(3);
    h.db.prepare(`DELETE FROM collections WHERE id IN ('ax', 'bx')`).run();
    invalidateMockRoutes();
  });

  it('a soft-deleted collection and a disabled mock stop being served after the write-path invalidation; nothing polls (no rebuild until a write)', async () => {
    server.setMockWorkspace(A);
    await server.startMockServer(port);
    const builds = server.__mockTest.routeBuilds();
    for (let i = 0; i < 20; i++) await get('/a2');
    expect(server.__mockTest.routeBuilds()).toBe(builds);
    h.db.prepare(`UPDATE collections SET deleted_at = 5 WHERE id = 'a2'`).run();
    invalidateMockRoutes();
    expect((await get('/a2')).status).toBe(404);
    h.db.prepare(`UPDATE collections SET deleted_at = NULL WHERE id = 'a2'`).run();
    invalidateMockRoutes();
    expect((await get('/a2')).status).toBe(200);
  });
});

