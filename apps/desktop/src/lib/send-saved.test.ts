import { describe, expect, it, vi } from 'vitest';

const saved = {
  id: 'r1',
  workspaceId: 'w1',
  collectionId: null,
  name: 'Login',
  method: 'POST',
  url: 'https://api.test/login?lang=en',
  queryParams: [{ id: 'q1', key: 'lang', value: 'en', enabled: true }],
  headers: [{ id: 'h1', key: 'X-Saved', value: 'yes', enabled: true }],
  bodyType: 'raw',
  body: { type: 'raw', language: 'json', content: '{"user":"saved"}' },
  auth: { type: 'none' },
};

vi.mock('@/lib/volt-api', () => ({
  voltApi: {
    'apiRequest:get': vi.fn(async () => saved),
    'env:list': vi.fn(async () => []),
    'env:getActive': vi.fn(async () => null),
    'collection:list': vi.fn(async () => []),
    'globals:list': vi.fn(async () => ({})),
  },
}));

const { prepareSavedSend, nodeUrl } = await import('./send-saved');

type Resolved = {
  url: string;
  headers: Record<string, string>;
  body: { type: string; content?: string };
};
const resolvedOf = async (o?: Parameters<typeof prepareSavedSend>[2]) => {
  const r = await prepareSavedSend('r1', 'test', o);
  if (!r.ok) throw new Error(r.error);
  return r.input.request as unknown as Resolved;
};

describe('prepareSavedSend overrides', () => {
  it('uses the saved request when a node has no overrides', async () => {
    const req = await resolvedOf();
    expect(req.url).toBe('https://api.test/login?lang=en');
    expect(req.headers['X-Saved']).toBe('yes');
    expect(req.body).toMatchObject({ type: 'raw', content: '{"user":"saved"}' });
  });

  it('replaces only the overridden fields', async () => {
    const req = await resolvedOf({
      headers: [{ id: 'h2', key: 'X-Chain', value: 'a', enabled: true }],
    });
    expect(req.headers['X-Chain']).toBe('a');
    expect(req.headers['X-Saved']).toBeUndefined();
    // Not overridden → still the saved values.
    expect(req.url).toBe('https://api.test/login?lang=en');
    expect(req.body).toMatchObject({ content: '{"user":"saved"}' });
  });

  it('rebuilds the query string from overridden params', async () => {
    const req = await resolvedOf({
      queryParams: [{ id: 'q2', key: 'lang', value: 'tr', enabled: true }],
      body: { type: 'raw', language: 'json', content: '{"user":"chain"}' },
    });
    expect(req.url).toBe('https://api.test/login?lang=tr');
    expect(req.body).toMatchObject({ content: '{"user":"chain"}' });
  });

  it('nodeUrl shows the overridden query', () => {
    expect(nodeUrl(saved.url)).toBe(saved.url);
    expect(nodeUrl(saved.url, { queryParams: [] })).toBe('https://api.test/login');
  });
});
