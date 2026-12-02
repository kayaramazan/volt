import { describe, expect, it } from 'vitest';
import { collectInheritedHeaders, resolveEffectiveAuth } from '@volt/shared';

// Chains are direct parent first, as collectColChain returns them.
const root = {
  id: 'root',
  name: 'Root',
  auth: { type: 'bearer', token: 'root-token' },
  headers: [
    { id: '1', key: 'X-Tenant', value: 'acme', enabled: true },
    { id: '2', key: 'X-Trace', value: 'on', enabled: true },
    { id: '3', key: 'X-Off', value: 'nope', enabled: false },
  ],
};
const mid = {
  id: 'mid',
  name: 'Mid',
  auth: { type: 'inherit' },
  headers: [{ id: '4', key: 'x-tenant', value: 'globex', enabled: true }],
};
const leaf = { id: 'leaf', name: 'Leaf', auth: { type: 'basic', username: 'u', password: 'p' }, headers: [] };

describe('resolveEffectiveAuth', () => {
  it('keeps a request’s own auth', () => {
    const r = resolveEffectiveAuth({ type: 'apiKey', key: 'k', value: 'v' }, [mid, root]);
    expect(r.auth.type).toBe('apiKey');
    expect(r.source).toBeNull();
  });

  it('walks past inheriting folders to the nearest concrete auth', () => {
    const r = resolveEffectiveAuth({ type: 'inherit' }, [mid, root]);
    expect(r.auth).toEqual(root.auth);
    expect(r.source?.name).toBe('Root');
  });

  it('prefers the deepest folder that defines auth', () => {
    const r = resolveEffectiveAuth({ type: 'inherit' }, [leaf, mid, root]);
    expect(r.auth.type).toBe('basic');
    expect(r.source?.name).toBe('Leaf');
  });

  it('treats an explicit "none" folder as a stop', () => {
    const none = { id: 'n', name: 'Public', auth: { type: 'none' } };
    expect(resolveEffectiveAuth({ type: 'inherit' }, [none, root]).auth.type).toBe('none');
  });

  it('falls back to none with nothing to inherit', () => {
    expect(resolveEffectiveAuth({ type: 'inherit' }, []).auth.type).toBe('none');
    expect(resolveEffectiveAuth({ type: 'inherit' }, [{ id: 'x' }]).auth.type).toBe('none');
  });
});

describe('collectInheritedHeaders', () => {
  it('merges root → deepest, deeper folder wins case-insensitively, skips disabled', () => {
    const h = collectInheritedHeaders([mid, root]);
    expect(h.map((x) => [x.key, x.value, x.source.name])).toEqual([
      ['X-Trace', 'on', 'Root'],
      ['x-tenant', 'globex', 'Mid'],
    ]);
  });

  it('is empty without folders', () => {
    expect(collectInheritedHeaders([])).toEqual([]);
  });
});

describe('resolveLocally with folder inheritance', async () => {
  // RequestEditor pulls in the IPC bridge at module load; stub it for node.
  (globalThis as { window?: unknown }).window ??= { volt: {} };
  const { resolveLocally } = await import('@/components/request/RequestEditor');
  const draft = {
    method: 'GET',
    url: 'https://api.test/x',
    headers: [{ key: 'X-Trace', value: 'off', enabled: true }],
    queryParams: [],
    bodyType: 'none',
    body: { type: 'none' },
    auth: { type: 'inherit' },
  };

  it('applies inherited auth + headers, request header overrides by name', () => {
    const { resolved } = resolveLocally(draft, null, [mid, root], {});
    expect(resolved.headers).toEqual({
      'x-tenant': 'globex',
      'X-Trace': 'off',
      Authorization: 'Bearer root-token',
    });
  });

  it('own auth wins over folder auth', () => {
    const { resolved } = resolveLocally({ ...draft, auth: { type: 'none' } }, null, [mid, root], {});
    expect(resolved.headers.Authorization).toBeUndefined();
  });
});
