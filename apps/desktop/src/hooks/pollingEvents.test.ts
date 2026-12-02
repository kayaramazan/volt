import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

// Minimal node-env harness: run effects synchronously, capture useQuery options.
const h = vi.hoisted(() => ({
  qc: null as unknown as import('@tanstack/react-query').QueryClient,
  handlers: new Set<(e: unknown) => void>(),
  captured: [] as Array<Record<string, unknown>>,
  cleanups: [] as Array<() => void>,
}));
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useEffect: (fn: () => (() => void) | void) => {
    h.cleanups.push(fn() as () => void);
  },
}));
vi.mock('@tanstack/react-query', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => h.qc,
  useQuery: (opts: Record<string, unknown>) => {
    h.captured.push(opts);
    return {};
  },
}));
vi.mock('@/lib/volt-api', () => ({
  voltApi: new Proxy({}, { get: () => vi.fn() }),
  onVoltEvent: (fn: (e: unknown) => void) => {
    h.handlers.add(fn);
    return () => h.handlers.delete(fn);
  },
}));
vi.mock('@/stores/toasts', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
// F3-01: useGlobals reads the selected workspace through the hook.
vi.mock('@/stores/selection', () => ({
  useSelection: Object.assign((sel: (s: { workspaceId: string }) => unknown) => sel({ workspaceId: 'w' }), {}),
}));
vi.mock('@/stores/drafts', () => ({ useDrafts: {} }));

import { useSyncEvents } from './useSyncEvents';
import { useAuthStatus, useGlobals, useMockStatus, useSyncStatus } from './useData';

const cleanups = h.cleanups;
const emit = (e: unknown) => h.handlers.forEach((f) => f(e));
// eslint-disable-next-line react-hooks/rules-of-hooks -- node-env harness, effects run synchronously
const mount = () => useSyncEvents();
const unmountAll = () => {
  while (cleanups.length) cleanups.pop()?.();
};

describe('renderer polling removal (P-06)', () => {
  let inv: { mock: { calls: unknown[][] } };
  beforeEach(() => {
    vi.useFakeTimers();
    h.qc = new QueryClient();
    h.handlers.clear();
    h.captured.length = 0;
    inv = vi.spyOn(h.qc, 'invalidateQueries');
  });
  afterEach(() => {
    unmountAll();
    vi.useRealTimers();
  });
  const keys = () => inv.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown[] }).queryKey));

  it('sync-status / mock-status / globals have no refetchInterval; auth-status only when logged in', () => {
    useSyncStatus();
    useMockStatus();
    useGlobals();
    useAuthStatus();
    const by = (k: string) => h.captured.find((o) => (o.queryKey as string[])[0] === k)!;
    expect(by('sync-status').refetchInterval).toBeUndefined();
    expect(by('mock-status').refetchInterval).toBeUndefined();
    expect(by('globals').refetchInterval).toBeUndefined();
    const ri = by('auth-status').refetchInterval as (q: unknown) => number | false;
    expect(ri({ state: { data: { loggedIn: true } } })).toBe(60_000);
    expect(ri({ state: { data: { loggedIn: false } } })).toBe(false);
    expect(ri({ state: { data: undefined } })).toBe(false);
  });

  it('mock:status event invalidates mock-status only', () => {
    mount();
    emit({ kind: 'mock:status', running: true, port: 1 });
    expect(keys()).toEqual(['["mock-status"]']);
  });

  it('sync:stateChanged invalidates sync-status', () => {
    mount();
    emit({ type: 'sync:stateChanged', state: 'syncing', pendingChanges: 2 });
    expect(keys()).toEqual(['["sync-status"]']);
  });

  it('successful mutation while logged in -> one debounced sync-status refresh', async () => {
    h.qc.setQueryData(['auth-status'], { loggedIn: true });
    mount();
    for (let i = 0; i < 3; i++) await h.qc.getMutationCache().build(h.qc, { mutationFn: async () => 1 }).execute(undefined);
    expect(keys()).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(keys()).toEqual(['["sync-status"]']);
  });

  it('mutation while logged out or failing does not refresh', async () => {
    h.qc.setQueryData(['auth-status'], { loggedIn: false });
    mount();
    await h.qc.getMutationCache().build(h.qc, { mutationFn: async () => 1 }).execute(undefined);
    h.qc.setQueryData(['auth-status'], { loggedIn: true });
    await h.qc.getMutationCache().build(h.qc, { mutationFn: async () => { throw new Error('x'); } }).execute(undefined).catch(() => {});
    vi.advanceTimersByTime(5_000);
    expect(keys()).toEqual([]);
  });

  it('unmount removes listeners and pending timer; remount does not duplicate', async () => {
    h.qc.setQueryData(['auth-status'], { loggedIn: true });
    mount();
    expect(h.handlers.size).toBe(1);
    await h.qc.getMutationCache().build(h.qc, { mutationFn: async () => 1 }).execute(undefined);
    unmountAll();
    expect(h.handlers.size).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(keys()).toEqual([]); // pending timer cleared
    mount(); mount(); unmountAll(); mount();
    expect(h.handlers.size).toBe(1);
    emit({ kind: 'mock:status' });
    expect(keys()).toEqual(['["mock-status"]']); // exactly once
    // mutation subscription detached after unmount too
    unmountAll();
    await h.qc.getMutationCache().build(h.qc, { mutationFn: async () => 1 }).execute(undefined);
    vi.advanceTimersByTime(5_000);
    expect(keys()).toEqual(['["mock-status"]']);
  });

  it('data:changed(collection) refreshes mock-status (activeMockCount)', () => {
    mount();
    emit({ type: 'data:changed', workspaceId: 'w', table: 'collection' });
    expect(keys()).toContain('["mock-status"]');
  });

  it('data:changed (MCP tool edits / pull) refreshes sync-status pending count', () => {
    mount();
    emit({ type: 'data:changed', workspaceId: 'w', table: 'request' });
    expect(keys()).toContain('["sync-status"]');
  });
});
