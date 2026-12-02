// F3-01: script globals are per workspace and written to this device only
// (queries.setGlobal → variable_local_values; never the synced row).
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  store: new Map<string, Map<string, string>>(),
  calls: [] as Array<[string, string, string | null]>,
}));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
// The renderer vite plugin rewrites node builtins (see resolve-f1.test.ts);
// hand the real ones back.
vi.mock('../../../node_modules/.vite-electron-renderer/crypto.mjs', () => {
  const c = (process as unknown as { getBuiltinModule(id: string): object }).getBuiltinModule('node:crypto');
  return { ...c, default: c };
});
vi.mock('../../../node_modules/.vite-electron-renderer/vm.mjs', () => {
  const v = (process as unknown as { getBuiltinModule(id: string): object }).getBuiltinModule('node:vm');
  return { ...v, default: v };
});
vi.mock('../http/engine', () => ({ cancelRequest: () => {}, executeRequest: async () => ({ ok: false }) }));
vi.mock('../db/queries', () => {
  const ws = (id: string) => h.store.get(id) ?? h.store.set(id, new Map()).get(id)!;
  return {
    getGlobal: (id: string, k: string) => ws(id).get(k),
    listGlobals: (id: string) => Object.fromEntries(ws(id)),
    setGlobal: (id: string, k: string, v: string | null) => {
      h.calls.push([id, k, v]);
      if (v === null) ws(id).delete(k);
      else ws(id).set(k, v);
    },
    deleteGlobal: (id: string, k: string) => {
      h.calls.push([id, k, null]);
      ws(id).delete(k);
    },
  };
});

import { runPostResponse } from './runner';

const req = { method: 'GET', url: 'https://x.test', headers: [], queryParams: [], bodyType: 'none', body: null, auth: null };
const res = { ok: true, status: 200, statusText: 'OK', headers: [], text: '{}', json: {}, size: 2, durationMs: 1 };

beforeEach(() => {
  h.store.clear();
  h.calls.length = 0;
});

describe('volt.globals in scripts (F3-01)', () => {
  it('set/unset write this workspace local value; non-strings are stored as JSON text', async () => {
    h.store.set('ws-b', new Map([['token', 'other-workspace']]));
    const r = await runPostResponse(
      `volt.globals.set('token', 'abc');
       pm.globals.set('obj', { a: 1 });
       pm.globals.set('n', 5);
       pm.globals.unset('gone');
       pm.test('reads back', () => {
         pm.expect(pm.globals.get('token')).to.eql('abc');
         pm.expect(pm.globals.get('n')).to.eql('5');
       });`,
      req,
      res,
      new Map(),
      null,
      { workspaceId: 'ws-a' },
    );
    expect(r.error).toBeNull();
    expect(r.tests.every((t) => t.passed)).toBe(true);
    expect(h.calls).toEqual([
      ['ws-a', 'token', 'abc'],
      ['ws-a', 'obj', '{"a":1}'],
      ['ws-a', 'n', '5'],
      ['ws-a', 'gone', null],
    ]);
    expect(h.store.get('ws-b')!.get('token')).toBe('other-workspace');
  });

  it('without a workspace, writes apply to the run only', async () => {
    const r = await runPostResponse(
      `pm.globals.set('k', 'v'); pm.test('t', () => pm.expect(pm.globals.get('k')).to.eql('v'));`,
      req,
      res,
      new Map(),
      null,
      {},
    );
    expect(r.tests.every((t) => t.passed)).toBe(true);
    expect(h.calls).toEqual([]);
  });
});
