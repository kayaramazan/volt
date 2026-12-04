// Test support: runs the REAL engine.ts + queries.ts + connection.ts (inline
// migrations, drizzle) on node:sqlite through a better-sqlite3 shim, against an
// in-memory fake backend with revisions. Import this file BEFORE anything else
// in a test and call `installMocks(vi)` shape through the hoisted `h`.
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
// vite-plugin-electron-renderer rewrites `node:*` imports under vitest; use the real builtins.
const fs = builtin<typeof import('node:fs')>('node:fs');
const os = builtin<typeof import('node:os')>('node:os');
const path = builtin<typeof import('node:path')>('node:path');
export { fs };

export interface Row {
  table: string;
  rowId: string;
  revision: string;
  op: 'upsert' | 'delete';
  data?: Record<string, unknown>;
  /** F4: last writer, next to `data` as the backend sends it. */
  updatedBy?: { id: string; name: string } | null;
  updatedAt?: string;
}

export const LEGACY = ['collection', 'request', 'environment'];

/** Fake sync backend with revisions, table filtering and a version switch. */
export class FakeServer {
  rev = 0;
  rows = new Map<string, Row>();
  pulls: URL[] = [];
  pushes: Array<{ baseRevision: string; changes: Array<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }> }> = [];
  /** Made visible to the test: return a Response (or throw) for a pull URL to simulate failures. */
  pullHook: ((u: URL) => Response | Error | null) | null = null;
  pushHook: ((body: { changes: Array<{ table: string; rowId: string }> }) => Response | null) | null = null;
  constructor(public version = 3, public workspaces: Array<{ id: string; name: string }> = []) {}

  put(
    table: string,
    rowId: string,
    data: Record<string, unknown>,
    op: 'upsert' | 'delete' = 'upsert',
    meta: Pick<Row, 'updatedBy' | 'updatedAt'> = {},
  ) {
    this.rev += 1;
    this.rows.set(`${table}:${rowId}`, { table, rowId, revision: String(this.rev), op, data, ...meta });
  }
  get(table: string, rowId: string) {
    return this.rows.get(`${table}:${rowId}`);
  }

  fetch = async (p: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(p, 'http://x');
    if (url.pathname === '/api/workspaces') return Response.json({ personal: this.workspaces.map((w) => ({ ...w, ownerUserId: 'u1', ownerTeamId: null, role: 'OWNER' })), team: [] });
    if (url.pathname === '/api/sync/pull') {
      this.pulls.push(url);
      const hook = this.pullHook?.(url);
      if (hook instanceof Error) throw hook;
      if (hook) return hook;
      const since = Number(url.searchParams.get('since') ?? '0');
      const csv = url.searchParams.get('tables');
      const allowed = this.version >= 3 && csv ? new Set(csv.split(',')) : new Set(LEGACY);
      const changes = [...this.rows.values()]
        .filter((r) => Number(r.revision) > since && allowed.has(r.table) && (this.version >= 3 || LEGACY.includes(r.table)))
        .map((r) => {
          if (this.version < 3 && r.data && r.table === 'collection') {
            const { mocks: _m, ...rest } = r.data;
            return { ...r, data: rest };
          }
          return r;
        })
        .sort((a, b) => Number(a.revision) - Number(b.revision));
      const body: Record<string, unknown> = { currentRevision: String(this.rev), changes };
      if (this.version >= 3) body.syncVersion = this.version;
      return Response.json(body);
    }
    if (url.pathname === '/api/sync/push') {
      const body = JSON.parse(String(init?.body)) as { baseRevision: string; changes: Array<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }> };
      this.pushes.push(body);
      const hook = this.pushHook?.(body);
      if (hook) return hook;
      if (this.version < 3 && body.changes.some((c) => !LEGACY.includes(c.table))) {
        return Response.json({ error: { code: 'VALIDATION_ERROR', message: 'invalid table' } }, { status: 400 });
      }
      if (Number(body.baseRevision) < this.rev) return Response.json({ error: { code: 'SYNC_CONFLICT' } }, { status: 409 });
      const applied = body.changes.map((c) => {
        this.rev += 1;
        const existing = this.rows.get(`${c.table}:${c.rowId}`);
        let data = c.data;
        if (c.table === 'collection' && c.op === 'upsert') {
          const mocks = this.version >= 3 ? (c.data?.mocks ?? existing?.data?.mocks ?? []) : (existing?.data?.mocks ?? []);
          data = { ...c.data, mocks };
        }
        this.rows.set(`${c.table}:${c.rowId}`, { table: c.table, rowId: c.rowId, revision: String(this.rev), op: c.op as 'upsert' | 'delete', data });
        return { table: c.table, rowId: c.rowId, revision: String(this.rev) };
      });
      return Response.json({ newRevision: String(this.rev), applied });
    }
    return new Response('{}', { status: 404 });
  };
}

export function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'volt-real-'));
}

export const mockDef = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  pathPattern: `/${id}`,
  enabled: true,
  status: 200,
  headers: [],
  contentType: 'application/json',
  body: '{}',
  delayMs: 0,
  ...extra,
});
