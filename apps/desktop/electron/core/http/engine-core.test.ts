// The engine against local servers: redirects, the cookie jar and a proxy.
import type { IncomingMessage, Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ResolvedRequest } from '@volt/shared';

import { CookieJar } from './cookies';
import { executeRequest, setEngineHost, type ProxyTarget } from './engine-core';

// Vitest aliases node builtins to renderer stubs that call a global
// `require`: give them one (before the engine is imported), and take the
// real modules for the test servers.
vi.hoisted(() => {
  const real = (process as unknown as { getBuiltinModule: (id: string) => unknown }).getBuiltinModule;
  (globalThis as { require?: unknown }).require ??= (id: string) => real(id);
});
const builtin = (process as unknown as { getBuiltinModule: <T>(id: string) => T }).getBuiltinModule;
const { createServer } = builtin<typeof import('node:http')>('node:http');
const { connect } = builtin<typeof import('node:net')>('node:net');

const servers: Server[] = [];
const seen: Array<{ url: string; method: string; headers: IncomingMessage['headers']; body: string }> = [];
let a = '';
let b = '';
let proxyUrl = '';
const tunnels: Array<{ target: string; auth: string | undefined }> = [];
let jar: CookieJar | null = null;
let proxy: ProxyTarget | null = null;

function api(): Promise<string> {
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body });
      const path = (req.url ?? '').split('?')[0];
      if (path === '/login') {
        res.writeHead(302, { location: '/me', 'set-cookie': ['sid=abc; Path=/; HttpOnly', 'theme=dark; Path=/'] });
        return res.end('redirecting');
      }
      if (path === '/see-other') return res.writeHead(303, { location: '/me' }).end();
      if (path === '/keep') return res.writeHead(307, { location: '/me' }).end();
      if (path === '/away') return res.writeHead(302, { location: `${b}/me` }).end();
      if (path === '/loop') return res.writeHead(302, { location: '/loop' }).end();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ cookie: req.headers.cookie ?? null, method: req.method, body }));
    });
  });
  servers.push(s);
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as { port: number }).port}`)));
}

beforeAll(async () => {
  a = await api();
  b = (await api()).replace('127.0.0.1', 'localhost');
  // A CONNECT proxy, which is what undici's ProxyAgent speaks.
  const p = createServer();
  p.on('connect', (req, socket) => {
    tunnels.push({ target: req.url ?? '', auth: req.headers['proxy-authorization'] });
    const [host, port] = (req.url ?? '').split(':');
    const upstream = connect(Number(port), host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  servers.push(p);
  proxyUrl = await new Promise((r) => p.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(p.address() as { port: number }).port}`)));
  setEngineHost({ cookieJar: () => jar, proxyFor: async () => proxy });
});
afterAll(() => {
  for (const s of servers) s.close();
  setEngineHost({ cookieJar: () => null, proxyFor: async () => null });
});
beforeEach(() => {
  seen.length = 0;
  tunnels.length = 0;
  jar = null;
  proxy = null;
});

let n = 0;
const send = async (over: Partial<ResolvedRequest>) => {
  const out = await executeRequest(`t-${n++}`, {
    method: 'GET',
    url: `${a}/me`,
    headers: {},
    body: { type: 'none' },
    timeoutMs: 5000,
    followRedirects: true,
    ignoreTlsErrors: false,
    ...over,
  } as ResolvedRequest);
  if (!out.ok) throw new Error(`${out.errorCode}: ${out.errorMessage}`);
  let json: { cookie: string | null; method: string; body: string } | null = null;
  try {
    json = JSON.parse(out.body?.toString('utf-8') ?? 'null');
  } catch {
    /* not a JSON response (a redirect page) */
  }
  return { out, json };
};

describe('redirects', () => {
  it('follows a 302 and keeps the method; a 303 becomes a GET without a body', async () => {
    const kept = await send({ url: `${a}/keep`, method: 'POST', body: { type: 'raw', content: 'x=1' } });
    expect(kept.json).toMatchObject({ method: 'POST', body: 'x=1' });
    const other = await send({ url: `${a}/see-other`, method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: { type: 'raw', content: 'x=1' } });
    expect(other.json).toMatchObject({ method: 'GET', body: '' });
    expect(seen.at(-1)!.headers['content-type']).toBeUndefined();
  });
  it('returns the redirect itself when following is off', async () => {
    const { out } = await send({ url: `${a}/login`, followRedirects: false });
    expect(out.ok && out.statusCode).toBe(302);
    expect(seen).toHaveLength(1);
  });
  it('stops after 10 redirects', async () => {
    const { out } = await send({ url: `${a}/loop` });
    expect(out.ok && out.statusCode).toBe(302);
    expect(seen).toHaveLength(11);
  });
  it('does not carry credentials to another origin', async () => {
    await send({ url: `${a}/away`, headers: { Authorization: 'Bearer secret', Cookie: 'mine=1', 'X-Trace': 't1' } });
    const last = seen.at(-1)!;
    expect(last.headers.host).toContain('localhost');
    expect(last.headers.authorization).toBeUndefined();
    expect(last.headers.cookie).toBeUndefined();
    expect(last.headers['x-trace']).toBe('t1');
  });
});

describe('cookie jar', () => {
  it('without a jar nothing is stored or sent', async () => {
    const { json } = await send({ url: `${a}/login` });
    expect(json?.cookie).toBeNull();
  });
  it('a cookie set on a redirect is sent on the next hop and on later requests', async () => {
    jar = new CookieJar();
    const first = await send({ url: `${a}/login` });
    expect(first.json?.cookie).toBe('sid=abc; theme=dark');
    const later = await send({});
    expect(later.json?.cookie).toBe('sid=abc; theme=dark');
    expect(jar.all().map((c) => c.name)).toEqual(['sid', 'theme']);
  });
  it('a cookie typed on the request wins and the rest are added', async () => {
    jar = new CookieJar();
    await send({ url: `${a}/login` });
    const { json } = await send({ headers: { cookie: 'sid=mine' } });
    expect(json?.cookie).toBe('sid=mine; theme=dark');
  });
  it('cookies stay with their host', async () => {
    jar = new CookieJar();
    await send({ url: `${a}/login` });
    const { json } = await send({ url: `${b}/me` });
    expect(json?.cookie).toBeNull();
  });
});

describe('proxy', () => {
  it('tunnels through the proxy with its credentials', async () => {
    proxy = { uri: proxyUrl, token: 'Basic Ym9iOnB3' };
    const { json } = await send({});
    expect(json?.method).toBe('GET');
    expect(tunnels).toHaveLength(1);
    expect(tunnels[0]).toEqual({ target: a.replace('http://', ''), auth: 'Basic Ym9iOnB3' });
  });
  it('a direct request does not touch the proxy', async () => {
    await send({});
    expect(tunnels).toHaveLength(0);
  });
  it('a proxy that cannot be reached is a clear failure', async () => {
    proxy = { uri: 'http://127.0.0.1:9' };
    const out = await executeRequest(`t-${n++}`, {
      method: 'GET', url: `${a}/me`, headers: {}, body: { type: 'none' }, timeoutMs: 5000, followRedirects: true, ignoreTlsErrors: false,
    } as ResolvedRequest);
    expect(out.ok).toBe(false);
  });
});
