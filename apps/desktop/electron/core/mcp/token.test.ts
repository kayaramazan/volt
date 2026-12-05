import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
// The renderer vite plugin rewrites node builtins (see scripts/runner-globals.test.ts);
// hand the real one back.
vi.mock('../../../node_modules/.vite-electron-renderer/crypto.mjs', () => {
  const c = (process as unknown as { getBuiltinModule(id: string): object }).getBuiltinModule('node:crypto');
  return { ...c, default: c };
});
vi.mock('../db/queries', () => ({
  getState: (k: string) => store.get(k) ?? null,
  setState: (k: string, v: string) => void store.set(k, v),
}));

const { getMcpToken, isAuthorized, rotateMcpToken } = await import('./token');

describe('MCP token', () => {
  beforeEach(() => store.clear());

  it('is created once and then reused', () => {
    const first = getMcpToken();
    expect(first).toMatch(/^volt_[A-Za-z0-9_-]{43}$/);
    expect(getMcpToken()).toBe(first);
  });

  it('rotating replaces it', () => {
    const first = getMcpToken();
    const next = rotateMcpToken();
    expect(next).not.toBe(first);
    expect(getMcpToken()).toBe(next);
  });

  it('accepts only the exact bearer token', () => {
    const t = getMcpToken();
    expect(isAuthorized(`Bearer ${t}`, t)).toBe(true);
    expect(isAuthorized(`bearer ${t}`, t)).toBe(true);
    expect(isAuthorized(undefined, t)).toBe(false);
    expect(isAuthorized('', t)).toBe(false);
    expect(isAuthorized(t, t)).toBe(false); // no scheme
    expect(isAuthorized(`Basic ${t}`, t)).toBe(false);
    expect(isAuthorized(`Bearer ${t}x`, t)).toBe(false);
    expect(isAuthorized(`Bearer ${t.slice(0, -1)}`, t)).toBe(false);
    expect(isAuthorized([`Bearer ${t}`], t)).toBe(false);
    expect(isAuthorized('Bearer ', '')).toBe(false);
  });
});
