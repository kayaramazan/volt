import { describe, expect, it, vi } from 'vitest';

import { MAX_IN_FLIGHT, collabErrorFor, createCollabClient } from './client';

const WS = '11111111-1111-4111-8111-111111111111';
const ROW = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function res(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

function make(fetchImpl: (path: string, init?: RequestInit) => Promise<Response>, hits: Array<{ key: string; value: string }> = []) {
  const authedFetch = vi.fn(fetchImpl);
  const findSecrets = vi.fn(() => hits);
  const client = createCollabClient({ authedFetch, signedIn: () => true, findSecrets });
  return { client, authedFetch, findSecrets };
}

describe('collabErrorFor', () => {
  it.each([
    [401, undefined, 'SIGNED_OUT'],
    [402, { error: { code: 'PLAN_LIMIT_EXCEEDED' } }, 'PLAN_LIMIT'],
    [403, { error: { code: 'PLAN_READ_ONLY' } }, 'PLAN_READ_ONLY'],
    [403, { error: { code: 'FORBIDDEN' } }, 'FORBIDDEN'],
    [404, { error: { code: 'HTTP_404' } }, 'UNSUPPORTED'],
    [404, { error: { code: 'ROW_NOT_FOUND' } }, 'NOT_FOUND'],
    [422, { error: { code: 'COMMENT_LIMIT' } }, 'COMMENT_LIMIT'],
    [422, { error: { code: 'VALIDATION' } }, 'TOO_LONG'],
    [429, { error: { code: 'RATE_LIMITED' } }, 'RATE_LIMITED'],
    [500, undefined, 'ERROR'],
  ])('%i %j -> %s', async (status, body, code) => {
    expect(await collabErrorFor(res(status, body))).toBe(code);
  });
});

describe('collab client', () => {
  it('lists comments with the cursor in the query', async () => {
    const { client, authedFetch } = make(async () => res(200, { comments: [], nextBefore: null }));
    const out = await client.call({ op: 'comments:list', key: 'k', workspaceId: WS, table: 'request', rowId: ROW, before: '42' });
    expect(out).toEqual({ ok: true, data: { comments: [], nextBefore: null } });
    const url = authedFetch.mock.calls[0]![0];
    expect(url).toContain('/api/collab/comments?');
    expect(url).toContain('before=42');
    expect(client.inFlightCount()).toBe(0);
  });

  it('stops a comment holding a secret before any request, with key names and redacted text', async () => {
    const { client, authedFetch } = make(async () => res(200, {}), [{ key: 'token', value: 'sk_live_abcdef' }]);
    const out = await client.call({ op: 'comments:create', workspaceId: WS, table: 'request', rowId: ROW, body: 'use sk_live_abcdef ok' });
    expect(out).toEqual({ ok: false, code: 'COMMENT_HAS_SECRET', keys: ['token'], redacted: 'use {{token}} ok' });
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('"Send anyway" skips the check and posts the text', async () => {
    const { client, authedFetch, findSecrets } = make(async () => res(201, { id: 'c1' }), [{ key: 't', value: 'sk_live_abcdef' }]);
    const out = await client.call({
      op: 'comments:create', workspaceId: WS, table: 'request', rowId: ROW, body: 'x sk_live_abcdef', allowSecret: true,
    });
    expect(out.ok).toBe(true);
    expect(findSecrets).not.toHaveBeenCalled();
    expect(JSON.parse(authedFetch.mock.calls[0]![1]!.body as string).body).toBe('x sk_live_abcdef');
  });

  it('checks an edit too, and rejects an over-long body without a request', async () => {
    const { client, authedFetch } = make(async () => res(200, {}), [{ key: 't', value: 'sk_live_abcdef' }]);
    const edit = await client.call({ op: 'comments:update', workspaceId: WS, commentId: ROW, body: 'sk_live_abcdef' });
    expect(edit).toMatchObject({ ok: false, code: 'COMMENT_HAS_SECRET' });
    const long = await client.call({ op: 'comments:create', workspaceId: WS, table: 'request', rowId: ROW, body: 'a'.repeat(4001) });
    expect(long).toEqual({ ok: false, code: 'TOO_LONG' });
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('maps a failed fetch to OFFLINE and an abort to ABORTED, and leaves no request in flight', async () => {
    const offline = make(async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    });
    expect(await offline.client.call({ op: 'members', key: 'm', workspaceId: WS })).toEqual({ ok: false, code: 'OFFLINE' });

    const slow = make((_p, init) => new Promise((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('aborted')))));
    const pending = slow.client.call({ op: 'members', key: 'm', workspaceId: WS });
    expect(slow.client.inFlightCount()).toBe(1);
    await slow.client.call({ op: 'abort', key: 'm' });
    expect(await pending).toEqual({ ok: false, code: 'ABORTED' });
    expect(slow.client.inFlightCount()).toBe(0);
  });

  it('caps requests in flight and abortAll clears them', async () => {
    const { client } = make((_p, init) => new Promise((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('x')))));
    const calls = Array.from({ length: MAX_IN_FLIGHT + 3 }, (_, i) =>
      client.call({ op: 'notifications:list', key: `k${i}` }),
    );
    expect(client.inFlightCount()).toBeLessThanOrEqual(MAX_IN_FLIGHT);
    client.abortAll();
    await Promise.all(calls);
    expect(client.inFlightCount()).toBe(0);
  });

  it('marks all as read with one request and reads an empty body', async () => {
    const { client, authedFetch } = make(async () => res(204));
    expect(await client.call({ op: 'notifications:read', all: true })).toEqual({ ok: true, data: {} });
    expect(authedFetch).toHaveBeenCalledTimes(1);
    expect(authedFetch.mock.calls[0]![1]!.body).toBe('{"all":true}');
  });

  it('answers SIGNED_OUT without a request when signed out', async () => {
    const authedFetch = vi.fn();
    const client = createCollabClient({ authedFetch, signedIn: () => false, findSecrets: () => [] });
    expect(await client.call({ op: 'members', key: 'm', workspaceId: WS })).toEqual({ ok: false, code: 'SIGNED_OUT' });
    expect(authedFetch).not.toHaveBeenCalled();
  });
});
