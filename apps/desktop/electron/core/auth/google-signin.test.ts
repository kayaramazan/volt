// Desktop Google sign-in: the loopback listener. Real sockets on 127.0.0.1,
// no Electron, no network beyond loopback.
import { describe, it, expect, vi } from 'vitest';

import { cancelGoogleSignIn, googleReasonText, receiveGoogleCode } from './google-signin';

// Vitest aliases node builtins to renderer stubs: hand the code the real ones.
const real = vi.hoisted(() => (id: string) => {
  const m = (process as unknown as { getBuiltinModule: (id: string) => object }).getBuiltinModule(id);
  return { default: m, ...m };
});
vi.mock('node:http', () => real('node:http'));
vi.mock('../../../node_modules/.vite-electron-renderer/http.mjs', () => real('node:http'));
vi.mock('node:crypto', () => real('node:crypto'));
vi.mock('../../../node_modules/.vite-electron-renderer/crypto.mjs', () => real('node:crypto'));

const { createHash } = (process as unknown as { getBuiltinModule: (id: string) => typeof import('node:crypto') }).getBuiltinModule('node:crypto');

const CODE = 'c'.repeat(43);

/** Runs a sign-in whose "browser" is the given function. */
function run(browser: (start: URL, loopback: string) => Promise<void> | void, timeoutMs?: number) {
  let opened: URL | null = null;
  let browserDone!: () => void;
  const browserFinished = new Promise<void>((r) => (browserDone = r));
  const result = receiveGoogleCode({
    apiBase: 'https://api.volt.test/',
    timeoutMs,
    openExternal: async (u) => {
      opened = new URL(u);
      // Like a real browser: answers later, never inside openExternal.
      setTimeout(() => void Promise.resolve(browser(opened!, `http://127.0.0.1:${opened!.searchParams.get('port')}`)).finally(browserDone), 5);
    },
  });
  return { result, opened: () => opened!, browserFinished };
}

describe('desktop Google sign-in', () => {
  it('opens the backend start address with a port and an S256 challenge, and returns the code with its verifier', async () => {
    const pages: string[] = [];
    const r = run(async (_s, loopback) => {
      const res = await fetch(`${loopback}/?code=${CODE}`);
      pages.push(await res.text());
    });
    const out = await r.result;
    await r.browserFinished;
    expect(out.code).toBe(CODE);
    const start = r.opened();
    expect(start.origin + start.pathname).toBe('https://api.volt.test/api/auth/google/start');
    expect(start.searchParams.get('client')).toBe('desktop');
    expect(start.searchParams.get('challenge')).toBe(createHash('sha256').update(out.verifier).digest('base64url'));
    expect(pages[0]).toContain("You're signed in");
    // The verifier never appears in anything the browser sees.
    expect(start.toString()).not.toContain(out.verifier);
    expect(pages[0]).not.toContain(out.verifier);
  });

  it('closes the listener afterwards', async () => {
    let loop = '';
    const r = run(async (_s, loopback) => {
      loop = loopback;
      await fetch(`${loopback}/?code=${CODE}`);
    });
    await r.result;
    await expect(fetch(`${loop}/?code=${CODE}`)).rejects.toThrow();
  });

  it('turns a refusal into a sentence and never echoes the query', async () => {
    const pages: string[] = [];
    const r = run(async (_s, loopback) => {
      pages.push(await (await fetch(`${loopback}/?error=unverified&x=%3Cscript%3E`)).text());
    });
    await expect(r.result).rejects.toThrow('Google has not verified this email address.');
    await r.browserFinished;
    expect(pages[0]).not.toContain('<script>');
  });

  it('ignores other paths and malformed codes, then still accepts the real one', async () => {
    const statuses: number[] = [];
    const r = run(async (_s, loopback) => {
      statuses.push((await fetch(`${loopback}/other?code=${CODE}`)).status);
      statuses.push((await fetch(`${loopback}/?code=short`)).status);
      statuses.push((await fetch(`${loopback}/?code=${CODE}`, { method: 'POST' })).status);
      statuses.push((await fetch(`${loopback}/?code=${CODE}`)).status);
    });
    expect((await r.result).code).toBe(CODE);
    await r.browserFinished;
    expect(statuses).toEqual([404, 400, 404, 200]);
  });

  it('times out', async () => {
    const r = run(() => undefined, 40);
    await expect(r.result).rejects.toThrow('timed out');
  });

  it('can be cancelled, and a new attempt cancels the one before it', async () => {
    const a = run(() => undefined);
    setTimeout(cancelGoogleSignIn, 20);
    await expect(a.result).rejects.toThrow('cancelled');

    const b = run(() => undefined);
    const bDone = b.result.catch((e: Error) => e.message);
    await new Promise((r) => setTimeout(r, 20));
    const c = run(async (_s, loopback) => void (await fetch(`${loopback}/?code=${CODE}`)));
    expect(await bDone).toContain('cancelled');
    expect((await c.result).code).toBe(CODE);
  });

  it('has a sentence for every reason', () => {
    expect(googleReasonText('denied')).toContain('cancelled');
    expect(googleReasonText('nonsense')).toContain("didn't work");
  });
});
