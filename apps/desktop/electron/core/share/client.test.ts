import { describe, expect, it, vi } from 'vitest';

import { createShareClient, pageUrl, shareErrorFor } from './client';

const WS = '11111111-1111-4111-8111-111111111111';
const COL = '22222222-2222-4222-8222-222222222222';

function client(over: Partial<Parameters<typeof createShareClient>[0]> = {}) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const respond = vi.fn<(path: string, init?: RequestInit) => Response | Promise<Response>>(() => Response.json({}));
  const deps = {
    authedFetch: async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return respond(path, init);
    },
    signedIn: () => true,
    findSecrets: vi.fn(() => [] as Array<{ key: string; value: string; start: number; end: number }>),
    base: () => 'https://api.example.test/',
    openExternal: vi.fn(),
    ...over,
  } as unknown as Parameters<typeof createShareClient>[0];
  return { c: createShareClient(deps), calls, respond, deps };
}

const view = { collectionId: COL, slug: 'abc', path: '/d/abc', title: 'T', bodies: false, sourceRevision: '3', publishedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z' };
const pre = { title: 'T', folders: 1, requests: 2, redactions: 1, bodies: false, htmlBytes: 100, text: 'plain text of the page' };

describe('error mapping', () => {
  const r = (status: number, code?: string) => shareErrorFor(new Response(code ? JSON.stringify({ error: { code } }) : '{}', { status }));
  it('maps status and server code', async () => {
    expect(await r(401)).toBe('SIGNED_OUT');
    expect(await r(402)).toBe('PLAN_LIMIT');
    expect(await r(403, 'PLAN_READ_ONLY')).toBe('PLAN_READ_ONLY');
    expect(await r(403, 'FOLDER_READ_ONLY')).toBe('FORBIDDEN');
    expect(await r(404, 'HTTP_404')).toBe('UNSUPPORTED');
    expect(await r(404, 'WORKSPACE_NOT_FOUND')).toBe('NOT_FOUND');
    expect(await r(422, 'DOCS_TOO_LARGE')).toBe('TOO_LARGE');
    expect(await r(429)).toBe('RATE_LIMITED');
    expect(await r(500)).toBe('ERROR');
  });
  it('joins base and path without double slashes', () => {
    expect(pageUrl('https://x.test//', '/d/a')).toBe('https://x.test/d/a');
  });
});

describe('docs:list', () => {
  it('returns the pages with their public url', async () => {
    const { c, respond, calls } = client();
    respond.mockReturnValue(Response.json({ items: [view] }));
    const res = await c.call({ op: 'docs:list', workspaceId: WS });
    expect(calls[0]!.path).toBe(`/api/docs/publish?workspaceId=${WS}`);
    expect(res).toMatchObject({ ok: true, data: [{ slug: 'abc', url: 'https://api.example.test/d/abc' }] });
  });
  it('signed out makes no request', async () => {
    const { c, calls } = client({ signedIn: () => false });
    expect(await c.call({ op: 'docs:list', workspaceId: WS })).toEqual({ ok: false, code: 'SIGNED_OUT' });
    expect(calls).toHaveLength(0);
  });
  it('a network failure is OFFLINE', async () => {
    const { c, respond } = client();
    respond.mockImplementation(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    expect(await c.call({ op: 'docs:list', workspaceId: WS })).toMatchObject({ ok: false });
  });
});

describe('docs:preview', () => {
  it('never returns the text: only counts and the names of secret variables found in it', async () => {
    const { c, respond, deps } = client();
    respond.mockReturnValue(Response.json(pre));
    (deps.findSecrets as ReturnType<typeof vi.fn>).mockReturnValue([{ key: 'token', value: 'zzzzzz', start: 0, end: 6 }]);
    const res = await c.call({ op: 'docs:preview', workspaceId: WS, collectionId: COL, bodies: true });
    expect(res.ok).toBe(true);
    const data = (res as { data: Record<string, unknown> }).data;
    expect(data.text).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain('plain text of the page');
    expect(data).toMatchObject({ requests: 2, redactions: 1, secretKeys: ['token'] });
    expect(deps.findSecrets).toHaveBeenCalledWith(WS, 'plain text of the page');
  });
});

describe('docs:publish', () => {
  it('stops with HAS_SECRET before publishing when the text holds a secret value', async () => {
    const { c, respond, calls, deps } = client();
    respond.mockReturnValue(Response.json(pre));
    (deps.findSecrets as ReturnType<typeof vi.fn>).mockReturnValue([{ key: 'k', value: 'v', start: 0, end: 1 }]);
    const res = await c.call({ op: 'docs:publish', workspaceId: WS, collectionId: COL, bodies: false });
    expect(res).toEqual({ ok: false, code: 'HAS_SECRET', keys: ['k'] });
    expect(calls.map((x) => x.path)).toEqual(['/api/docs/preview']);
  });
  it('publishes after the scan is clean, opens the page once when asked', async () => {
    const { c, respond, calls, deps } = client();
    respond.mockImplementation((path) => (path === '/api/docs/preview' ? Response.json(pre) : Response.json(view)));
    const res = await c.call({ op: 'docs:publish', workspaceId: WS, collectionId: COL, bodies: false, openAfter: true });
    expect(res).toMatchObject({ ok: true, data: { url: 'https://api.example.test/d/abc' } });
    expect(calls.map((x) => x.path)).toEqual(['/api/docs/preview', '/api/docs/publish']);
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ workspaceId: WS, collectionId: COL, options: { bodies: false } });
    expect(deps.openExternal).toHaveBeenCalledWith('https://api.example.test/d/abc');
  });
  it('"Publish anyway" skips the scan; an update does not open the browser', async () => {
    const { c, respond, calls, deps } = client();
    respond.mockReturnValue(Response.json(view));
    (deps.findSecrets as ReturnType<typeof vi.fn>).mockReturnValue([{ key: 'k', value: 'v', start: 0, end: 1 }]);
    const res = await c.call({ op: 'docs:publish', workspaceId: WS, collectionId: COL, bodies: true, allowSecret: true });
    expect(res.ok).toBe(true);
    expect(calls.map((x) => x.path)).toEqual(['/api/docs/publish']);
    expect(deps.openExternal).not.toHaveBeenCalled();
  });
  it('a failing browser launch does not fail the publish', async () => {
    const { c, respond, deps } = client({ openExternal: vi.fn(() => Promise.reject(new Error('no browser'))) });
    respond.mockReturnValue(Response.json(view));
    expect(await c.call({ op: 'docs:publish', workspaceId: WS, collectionId: COL, bodies: false, allowSecret: true, openAfter: true })).toMatchObject({ ok: true });
    expect(deps.openExternal).toHaveBeenCalled();
  });
  it('plan and size errors come through as codes', async () => {
    const { c, respond } = client();
    respond.mockReturnValue(Response.json({ error: { code: 'DOCS_TOO_LARGE' } }, { status: 422 }));
    expect(await c.call({ op: 'docs:preview', workspaceId: WS, collectionId: COL, bodies: false })).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    respond.mockReturnValue(Response.json({ error: { code: 'PLAN_LIMIT_EXCEEDED' } }, { status: 402 }));
    expect(await c.call({ op: 'docs:publish', workspaceId: WS, collectionId: COL, bodies: false, allowSecret: true })).toMatchObject({ ok: false, code: 'PLAN_LIMIT' });
  });
});

describe('docs:unpublish and folder:access', () => {
  it('unpublish is a DELETE with both ids', async () => {
    const { c, calls } = client();
    expect((await c.call({ op: 'docs:unpublish', workspaceId: WS, collectionId: COL })).ok).toBe(true);
    expect(calls[0]!.path).toBe(`/api/docs/publish?workspaceId=${WS}&collectionId=${COL}`);
    expect(calls[0]!.init?.method).toBe('DELETE');
  });
  it('folder access is one PUT with the list or null', async () => {
    const { c, calls, respond } = client();
    respond.mockReturnValue(Response.json({ collectionId: COL, editors: [WS], newRevision: '9' }));
    const res = await c.call({ op: 'folder:access', workspaceId: WS, collectionId: COL, editors: [WS] });
    expect(res).toMatchObject({ ok: true, data: { newRevision: '9' } });
    expect(calls[0]!.path).toBe('/api/sync/folder-access');
    expect(calls[0]!.init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ workspaceId: WS, collectionId: COL, editors: [WS] });
    await c.call({ op: 'folder:access', workspaceId: WS, collectionId: COL, editors: null });
    expect(JSON.parse(String(calls[1]!.init?.body)).editors).toBeNull();
  });
  it('a non-owner gets FORBIDDEN', async () => {
    const { c, respond } = client();
    respond.mockReturnValue(Response.json({ error: { code: 'INSUFFICIENT_ROLE' } }, { status: 403 }));
    expect(await c.call({ op: 'folder:access', workspaceId: WS, collectionId: COL, editors: [] })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});
