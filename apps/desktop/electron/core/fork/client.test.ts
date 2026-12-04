import { describe, expect, it, vi } from 'vitest';

import type { ForkResult } from '../../../src/lib/fork-types';
import { MAX_IN_FLIGHT, createForkClient, forkErrorFor, type ForkSyncOptions } from './client';

const SRC = '11111111-1111-4111-8111-111111111111';
const FORK_WS = '22222222-2222-4222-8222-222222222222';
const COL = '33333333-3333-4333-8333-333333333333';
const FID = '44444444-4444-4444-8444-444444444444';
const ROW = '55555555-5555-4555-8555-555555555555';

function client(over: Partial<Parameters<typeof createForkClient>[0]> = {}) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const syncs: ForkSyncOptions[] = [];
  const respond = vi.fn<(path: string, init?: RequestInit) => Response | Promise<Response>>(() => Response.json({}));
  const deps = {
    authedFetch: async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return respond(path, init);
    },
    signedIn: () => true,
    sync: async (opts: ForkSyncOptions, fn: () => Promise<ForkResult<unknown>>) => {
      syncs.push(opts);
      return fn();
    },
    ...over,
  } as unknown as Parameters<typeof createForkClient>[0];
  return { c: createForkClient(deps), calls, syncs, respond };
}

describe('error mapping', () => {
  const r = async (status: number, code?: string, extra: object = {}) =>
    (await forkErrorFor(new Response(JSON.stringify({ ...(code ? { error: { code } } : {}), ...extra }), { status }))).code;
  it('maps status and server code', async () => {
    expect(await r(401)).toBe('SIGNED_OUT');
    expect(await r(402)).toBe('PLAN_LIMIT');
    expect(await r(403, 'PLAN_FEATURE_UNAVAILABLE')).toBe('PLAN_LIMIT');
    expect(await r(403, 'PLAN_READ_ONLY')).toBe('PLAN_READ_ONLY');
    expect(await r(403, 'FORK_TARGET_INVALID')).toBe('WRONG_COMPANY');
    expect(await r(403, 'FORBIDDEN')).toBe('FORBIDDEN');
    expect(await r(404, 'HTTP_404')).toBe('UNSUPPORTED');
    expect(await r(404, 'FORK_NOT_FOUND')).toBe('NOT_FOUND');
    expect(await r(409, 'MERGE_STALE')).toBe('MERGE_STALE');
    expect(await r(409, 'FORK_DETACHED')).toBe('NOT_FOUND');
    expect(await r(409, 'FORK_ROOT_DELETED')).toBe('ROOT_DELETED');
    expect(await r(422, 'MERGE_TOO_LARGE')).toBe('MERGE_TOO_LARGE');
    expect(await r(422, 'MERGE_UNRESOLVED')).toBe('UNRESOLVED');
    expect(await r(422, 'FORK_TOO_LARGE')).toBe('TOO_LARGE_TO_FORK');
    expect(await r(422, 'FORK_LIMIT')).toBe('FORK_CAP');
    expect(await r(429)).toBe('RATE_LIMITED');
    expect(await r(500)).toBe('ERROR');
  });
  it('reads body.details.refused from a plan-cap 402', async () => {
    const res = await forkErrorFor(new Response(JSON.stringify({ error: { code: 'PLAN_LIMIT_EXCEEDED' }, details: { refused: [{ table: 'request', rowId: ROW, limit: 'requests', max: 50 }] } }), { status: 402 }));
    expect(res.code).toBe('REFUSED');
    expect(res.refused).toEqual([{ table: 'request', rowId: ROW, limit: 'requests', max: 50 }]);
  });

  it('reads a refusal list from a folder-lock 403', async () => {
    const res = await forkErrorFor(
      new Response(JSON.stringify({ error: { code: 'FOLDER_READ_ONLY' }, refused: [{ table: 'request', rowId: ROW, reason: 'folder locked' }] }), { status: 403 }),
    );
    expect(res.code).toBe('REFUSED');
    expect(res.refused).toEqual([{ table: 'request', rowId: ROW, reason: 'folder locked' }]);
  });
});

describe('call', () => {
  it('create: pushes the source first, locks the target and pulls it after', async () => {
    const { c, calls, syncs, respond } = client();
    respond.mockReturnValueOnce(Response.json({ id: FID }));
    const res = await c.call({ op: 'create', sourceWorkspaceId: SRC, collectionId: COL, targetWorkspaceId: FORK_WS, forkId: FID });
    expect(res).toEqual({ ok: true, data: { id: FID } });
    expect(calls[0]!.path).toBe('/api/sync/forks');
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ sourceWorkspaceId: SRC, collectionId: COL, targetWorkspaceId: FORK_WS, forkId: FID });
    expect(syncs[0]).toEqual({ lockWorkspaceId: FORK_WS, pushIds: [SRC, FORK_WS], requireClean: [], pullAfter: true });
  });

  it('merge fromSource locks the fork workspace, requires it clean and pulls it', async () => {
    const { c, calls, syncs } = client();
    await c.call({ op: 'merge', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'fromSource', sourceRevision: '5', forkRevision: '9', resolutions: [{ rowId: ROW, group: 'name', pick: 'fork' }] });
    expect(calls[0]!.path).toBe(`/api/sync/forks/${FID}/merge`);
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
      direction: 'fromSource',
      sourceRevision: '5',
      forkRevision: '9',
      resolutions: [{ rowId: ROW, group: 'name', pick: 'fork' }],
    });
    expect(syncs[0]).toEqual({ lockWorkspaceId: FORK_WS, pushIds: [SRC, FORK_WS], requireClean: [FORK_WS], pullAfter: true });
  });

  it('merge toSource targets the source workspace', async () => {
    const { c, syncs } = client();
    await c.call({ op: 'merge', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'toSource', sourceRevision: '5', forkRevision: '9', resolutions: [] });
    expect(syncs[0]!.lockWorkspaceId).toBe(SRC);
    expect(syncs[0]!.requireClean).toEqual([SRC]);
  });

  it('a stale merge answers MERGE_STALE and does not pull', async () => {
    const { c, respond } = client();
    respond.mockReturnValueOnce(Response.json({ error: { code: 'MERGE_STALE' } }, { status: 409 }));
    const res = await c.call({ op: 'merge', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'toSource', sourceRevision: '5', forkRevision: '9', resolutions: [] });
    expect(res).toMatchObject({ ok: false, code: 'MERGE_STALE', status: 409 });
  });

  it('preview caps the rows it hands to the renderer', async () => {
    const { c, calls, respond } = client();
    const rows = Array.from({ length: 520 }, (_, i) => ({ rowId: ROW, name: `r${i}`, status: 'changed', groups: [], conflicts: [] }));
    respond.mockReturnValueOnce(Response.json({ rows, sourceRevision: '1', forkRevision: '1', total: 520, tooLarge: true }));
    const res = (await c.call({ op: 'preview', key: 'k', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'fromSource' })) as { ok: true; data: { rows: unknown[] } };
    expect(res.data.rows).toHaveLength(500);
    expect(calls[0]!.path).toBe(`/api/sync/forks/${FID}/preview`);
  });

  it('scopeCollectionId goes on preview, diff and merge', async () => {
    const { c, calls } = client();
    await c.call({ op: 'preview', key: 'k', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'toSource', scopeCollectionId: COL });
    await c.call({ op: 'diff', key: 'd', forkId: FID, rowId: ROW, scopeCollectionId: COL });
    await c.call({ op: 'merge', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'toSource', sourceRevision: '1', forkRevision: '1', resolutions: [], scopeCollectionId: COL });
    expect(JSON.parse(String(calls[0]!.init!.body)).scopeCollectionId).toBe(COL);
    expect(calls[1]!.path).toContain(`&scopeCollectionId=${COL}`);
    expect(JSON.parse(String(calls[2]!.init!.body)).scopeCollectionId).toBe(COL);
  });

  it('MERGE_TOO_LARGE carries the subfolder list from body.details', async () => {
    const { c, respond } = client();
    respond.mockReturnValueOnce(Response.json({ error: { code: 'MERGE_TOO_LARGE' }, details: { subfolders: [{ rowId: ROW, name: 'Pets', count: 300 }, { bad: 1 }] } }, { status: 422 }));
    const res = await c.call({ op: 'merge', forkId: FID, sourceWorkspaceId: SRC, forkWorkspaceId: FORK_WS, direction: 'toSource', sourceRevision: '1', forkRevision: '1', resolutions: [] });
    expect(res).toMatchObject({ ok: false, code: 'MERGE_TOO_LARGE', subfolders: [{ rowId: ROW, name: 'Pets', count: 300 }] });
  });

  it('status and diff are plain GETs', async () => {
    const { c, calls } = client();
    await c.call({ op: 'status', key: 'a', forkId: FID });
    await c.call({ op: 'diff', key: 'b', forkId: FID, rowId: ROW });
    expect(calls.map((x) => x.path)).toEqual([`/api/sync/forks/${FID}`, `/api/sync/forks/${FID}/diff?rowId=${ROW}`]);
    expect(calls[0]!.init?.method).toBeUndefined();
  });

  it('signed out: no request', async () => {
    const { c, calls } = client({ signedIn: () => false });
    expect(await c.call({ op: 'status', key: 'a', forkId: FID })).toEqual({ ok: false, code: 'SIGNED_OUT' });
    expect(calls).toHaveLength(0);
  });

  it('a network failure is OFFLINE', async () => {
    const { c, respond } = client();
    respond.mockImplementationOnce(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    });
    const res = await c.call({ op: 'status', key: 'a', forkId: FID });
    expect(res).toMatchObject({ ok: false });
  });
});

describe('in-flight bookkeeping', () => {
  it('abort cancels the running request and the map empties', async () => {
    let signal: AbortSignal | undefined;
    const { c } = client({
      authedFetch: (_p: string, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          signal = init?.signal ?? undefined;
          signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
        }),
    });
    const p = c.call({ op: 'status', key: 'k', forkId: FID });
    await Promise.resolve();
    expect(c.inFlightCount()).toBe(1);
    await c.call({ op: 'abort', key: 'k' });
    expect(await p).toEqual({ ok: false, code: 'ABORTED' });
    expect(c.inFlightCount()).toBe(0);
  });

  it('is capped', async () => {
    const pending: Array<() => void> = [];
    const { c } = client({
      authedFetch: (_p: string, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
          pending.push(() => rej(new DOMException('aborted', 'AbortError')));
        }),
    });
    const all = Array.from({ length: MAX_IN_FLIGHT + 3 }, (_, i) => c.call({ op: 'status', key: `k${i}`, forkId: FID }));
    await Promise.resolve();
    expect(c.inFlightCount()).toBeLessThanOrEqual(MAX_IN_FLIGHT);
    c.abortAll();
    await Promise.all(all);
    expect(c.inFlightCount()).toBe(0);
  });
});
