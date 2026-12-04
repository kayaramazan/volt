import { describe, expect, it } from 'vitest';

import { MAX_IN_FLIGHT, createHistoryClient, errorCodeFor, isNetworkError } from './history';

const WS = '11111111-1111-4111-8111-111111111111';
const ROW = '22222222-2222-4222-8222-222222222222';

function deferredFetch() {
  const calls: Array<{ path: string; signal?: AbortSignal | null; resolve: (r: Response) => void; reject: (e: unknown) => void }> = [];
  const fetch = (path: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? null;
      calls.push({ path, signal, resolve, reject });
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  return { calls, fetch };
}

describe('history client', () => {
  it('list: one GET with workspace, table, row and cursor; returns the page as is', async () => {
    const paths: string[] = [];
    const client = createHistoryClient({
      signedIn: () => true,
      authedFetch: async (p) => {
        paths.push(p);
        return Response.json({ entries: [{ revision: '9' }], nextCursor: '9' });
      },
    });
    const first = await client.call({ op: 'list', key: 'k1', workspaceId: WS, table: 'request', rowId: ROW });
    const next = await client.call({ op: 'list', key: 'k2', workspaceId: WS, table: 'request', rowId: ROW, cursor: '9' });
    expect(first).toEqual({ ok: true, data: { entries: [{ revision: '9' }], nextCursor: '9' } });
    expect(next.ok).toBe(true);
    expect(paths[0]).toBe(`/api/sync/history?workspaceId=${WS}&table=request&rowId=${ROW}`);
    expect(paths[1]).toContain('&cursor=9');
    expect(client.inFlightCount()).toBe(0);
  });

  it('entry: GET /history/entry with the revision', async () => {
    let path = '';
    const client = createHistoryClient({
      signedIn: () => true,
      authedFetch: async (p) => {
        path = p;
        return Response.json({ before: {}, after: {} });
      },
    });
    await client.call({ op: 'entry', key: 'e', workspaceId: WS, table: 'request', rowId: ROW, revision: '42' });
    expect(path).toBe(`/api/sync/history/entry?workspaceId=${WS}&table=request&rowId=${ROW}&revision=42`);
    await client.call({ op: 'entry', key: 'e', workspaceId: WS, table: 'request', rowId: ROW, revision: '42', full: true });
    expect(path).toContain('&full=1');
  });

  it('abort (panel closed): the request is cancelled, answers ABORTED, and nothing stays in flight', async () => {
    const f = deferredFetch();
    const client = createHistoryClient({ signedIn: () => true, authedFetch: f.fetch });
    const p = client.call({ op: 'list', key: 'k', workspaceId: WS, table: 'collection', rowId: ROW });
    await Promise.resolve();
    expect(client.inFlightCount()).toBe(1);
    await client.call({ op: 'abort', key: 'k' });
    expect(await p).toEqual({ ok: false, code: 'ABORTED' });
    expect(f.calls[0]!.signal!.aborted).toBe(true);
    expect(client.inFlightCount()).toBe(0);
  });

  it('abortAll (sign-out) cancels everything', async () => {
    const f = deferredFetch();
    const client = createHistoryClient({ signedIn: () => true, authedFetch: f.fetch });
    const a = client.call({ op: 'list', key: 'a', workspaceId: WS, table: 'request', rowId: ROW });
    const b = client.call({ op: 'entry', key: 'b', workspaceId: WS, table: 'request', rowId: ROW, revision: '1' });
    client.abortAll();
    expect(await a).toEqual({ ok: false, code: 'ABORTED' });
    expect(await b).toEqual({ ok: false, code: 'ABORTED' });
  });

  it('the in-flight map is bounded: past the cap the oldest request is aborted', async () => {
    const f = deferredFetch();
    const client = createHistoryClient({ signedIn: () => true, authedFetch: f.fetch });
    const all = Array.from({ length: MAX_IN_FLIGHT + 1 }, (_, i) => client.call({ op: 'entry', key: `k${i}`, workspaceId: WS, table: 'request', rowId: ROW, revision: String(i) }));
    await Promise.resolve();
    expect(client.inFlightCount()).toBe(MAX_IN_FLIGHT);
    expect(await all[0]).toEqual({ ok: false, code: 'ABORTED' });
    client.abortAll();
    await Promise.all(all);
  });

  it('a second request under the same key replaces the first', async () => {
    const f = deferredFetch();
    const client = createHistoryClient({ signedIn: () => true, authedFetch: f.fetch });
    const first = client.call({ op: 'entry', key: 'same', workspaceId: WS, table: 'request', rowId: ROW, revision: '1' });
    const second = client.call({ op: 'entry', key: 'same', workspaceId: WS, table: 'request', rowId: ROW, revision: '2' });
    expect(await first).toEqual({ ok: false, code: 'ABORTED' });
    f.calls[1]!.resolve(Response.json({ before: null, after: {} }));
    expect((await second).ok).toBe(true);
  });

  it('signed out: no request at all', async () => {
    let n = 0;
    const client = createHistoryClient({ signedIn: () => false, authedFetch: async () => (n++, Response.json({})) });
    expect(await client.call({ op: 'list', key: 'k', workspaceId: WS, table: 'request', rowId: ROW })).toEqual({ ok: false, code: 'SIGNED_OUT' });
    expect(n).toBe(0);
  });

  it('offline (connection refused / fetch failed) answers OFFLINE; other throws answer ERROR', async () => {
    const refused = createHistoryClient({
      signedIn: () => true,
      authedFetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      },
    });
    expect(await refused.call({ op: 'entry', key: 'k', workspaceId: WS, table: 'request', rowId: ROW, revision: '1' })).toEqual({ ok: false, code: 'OFFLINE' });
    const broken = createHistoryClient({
      signedIn: () => true,
      authedFetch: async () => {
        throw new Error('boom');
      },
    });
    expect(await broken.call({ op: 'entry', key: 'k', workspaceId: WS, table: 'request', rowId: ROW, revision: '1' })).toEqual({ ok: false, code: 'ERROR' });
  });
});

describe('errorCodeFor', () => {
  it('old server (route missing) vs a row or workspace the user cannot see', async () => {
    expect(await errorCodeFor(Response.json({ error: { code: 'HTTP_404', message: 'Cannot GET /api/sync/history' } }, { status: 404 }))).toBe('UNSUPPORTED');
    expect(await errorCodeFor(new Response('Not Found', { status: 404 }))).toBe('UNSUPPORTED');
    expect(await errorCodeFor(Response.json({ error: { code: 'HISTORY_NOT_FOUND' } }, { status: 404 }))).toBe('NOT_FOUND');
    expect(await errorCodeFor(Response.json({ error: { code: 'WORKSPACE_NOT_FOUND' } }, { status: 404 }))).toBe('NOT_FOUND');
    expect(await errorCodeFor(new Response('', { status: 401 }))).toBe('SIGNED_OUT');
    expect(await errorCodeFor(new Response('', { status: 403 }))).toBe('FORBIDDEN');
    expect(await errorCodeFor(new Response('', { status: 500 }))).toBe('ERROR');
  });

  it('isNetworkError', () => {
    expect(isNetworkError({ cause: { code: 'ENOTFOUND' } })).toBe(true);
    expect(isNetworkError(new TypeError('fetch failed'))).toBe(true);
    expect(isNetworkError(new Error('x'))).toBe(false);
  });
});
