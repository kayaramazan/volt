// 401 handling in the auth manager: confirmed 401 drops the session and
// notifies the renderer once; network errors and 5xx keep the keychain token.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  sent: [] as unknown[],
  secrets: new Map<string, string>(),
  kv: new Map<string, string>(),
}));

vi.mock('electron', () => ({
  app: { isPackaged: false, getVersion: () => '0.0.0' },
  shell: { openExternal: async () => undefined },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: (_c: string, e: unknown) => h.sent.push(e) } }] },
}));
vi.mock('node:os', () => ({ default: { hostname: () => 'h' } }));
vi.mock('../../../node_modules/.vite-electron-renderer/os.mjs', () => ({ default: { hostname: () => 'h' } }));
// Google sign-in is tested in google-signin.test.ts; here it only must not load node:http.
vi.mock('./google-signin', () => ({ receiveGoogleCode: async () => ({ code: 'c'.repeat(43), verifier: 'v'.repeat(43) }) }));
vi.mock('./keychain', () => ({
  setSecret: async (k: string, v: string) => void h.secrets.set(k, v),
  getSecret: async (k: string) => h.secrets.get(k) ?? null,
  deleteSecret: async (k: string) => void h.secrets.delete(k),
}));
vi.mock('../db/queries', () => ({
  setState: (k: string, v: string) => void h.kv.set(k, v),
  getState: (k: string) => h.kv.get(k) ?? null,
  deleteState: (k: string) => void h.kv.delete(k),
}));

type Manager = typeof import('./manager');
let m: Manager;
const fetchMock = vi.fn();

beforeEach(async () => {
  h.sent = [];
  h.secrets.clear();
  h.kv.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
  m = await import('./manager');
});
afterEach(() => vi.unstubAllGlobals());

async function signIn() {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ sessionId: 's1', user: { id: 'u', email: 'a@b.c', name: 'A' } }), { status: 200 }),
  );
  await m.login('a@b.c', 'pw');
}

describe('401 handling', () => {
  it('authedFetch 401 clears the session, deletes the token and emits auth:statusChanged once', async () => {
    await signIn();
    expect(m.currentUser()).not.toBeNull();
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    const res = await m.authedFetch('/api/x');
    expect(res.status).toBe(401);
    expect(m.currentUser()).toBeNull();
    expect(m.currentSessionToken()).toBeNull();
    expect(h.secrets.size).toBe(0);
    expect(h.sent).toEqual([{ type: 'auth:statusChanged', loggedIn: false, reason: 'session-expired' }]);
    await m.expireSession(); // already signed out: no second event
    expect(h.sent).toHaveLength(1);
  });

  it('a network error or 500 keeps the session and the keychain token', async () => {
    await signIn();
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(m.authedFetch('/api/x')).rejects.toThrow();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    await m.authedFetch('/api/x');
    expect(m.currentSessionToken()).toBe('s1');
    expect(h.secrets.get('session.current')).toBe('s1');
    expect(h.sent).toHaveLength(0);
  });

  it('restoreSession deletes the token only on a confirmed 401', async () => {
    h.secrets.set('session.current', 'old');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    await m.restoreSession();
    expect(h.secrets.get('session.current')).toBe('old');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await m.restoreSession();
    expect(h.secrets.get('session.current')).toBe('old');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    expect(await m.restoreSession()).toBeNull();
    expect(h.secrets.size).toBe(0);
  });
});

describe('F1-06 tester: concurrency and races', () => {
  it('20 parallel requests all answered 401 expire the session once (one event, one keychain delete)', async () => {
    await signIn();
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    await Promise.all(Array.from({ length: 20 }, () => m.authedFetch('/api/x')));
    expect(h.sent).toHaveLength(1);
    expect(m.currentSessionToken()).toBeNull();
    // later calls while signed out throw locally instead of hitting the network
    fetchMock.mockClear();
    await expect(m.authedFetch('/api/x')).rejects.toThrow(/Not logged in/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a late 401 for an old token does not sign out a newer login', async () => {
    await signIn();
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (release = () => r(new Response('{}', { status: 401 })))));
    const inflight = m.authedFetch('/api/slow');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sessionId: 's2', user: { id: 'u', email: 'a@b.c', name: 'A' } }), { status: 200 }),
    );
    await m.login('a@b.c', 'pw');
    release();
    await inflight;
    expect(m.currentSessionToken()).toBe('s2');
    expect(h.secrets.get('session.current')).toBe('s2');
    expect(h.sent).toHaveLength(0);
  });

  it('403 and 404 do not expire the session', async () => {
    await signIn();
    for (const status of [403, 404, 429, 502]) fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
    for (let i = 0; i < 4; i++) await m.authedFetch('/api/x');
    expect(m.currentSessionToken()).toBe('s1');
    expect(h.sent).toHaveLength(0);
  });

  it('Google sign-in trades the one-time code and its verifier for a stored session', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sessionId: 'g1', user: { id: 'u', email: 'a@b.c', name: 'A' }, device: { id: 'd1' } }), { status: 200 }),
    );
    await m.loginWithGoogle();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/auth/google/exchange');
    expect(JSON.parse(init.body as string)).toMatchObject({ code: 'c'.repeat(43), verifier: 'v'.repeat(43), device: { appVersion: '0.0.0' } });
    expect(m.currentSessionToken()).toBe('g1');
    expect(m.currentUser()?.email).toBe('a@b.c');
    expect(h.secrets.get('session.current')).toBe('g1');
  });

  it('a refused Google exchange stores nothing and reports the server message', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'TOKEN_INVALID', message: 'This link is invalid or has expired.' } }), { status: 400 }),
    );
    await expect(m.loginWithGoogle()).rejects.toThrow('This link is invalid or has expired.');
    expect(m.currentSessionToken()).toBeNull();
    expect(h.secrets.size).toBe(0);
  });
});
