// Settings → Network: the cookie jar and a custom proxy, against local servers.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/network-smoke.ts [out-dir]
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { launch } from './launcher';

type W = { volt: Record<string, (i: object) => Promise<unknown>> };

(async () => {
  const out = process.argv[2];
  if (out) mkdirSync(out, { recursive: true });

  const seen: Array<{ url: string; cookie: string | undefined }> = [];
  const server = createServer((req, res) => {
    seen.push({ url: req.url ?? '', cookie: req.headers.cookie });
    if (req.url === '/login') {
      res.writeHead(302, { location: '/me', 'set-cookie': ['sid=abc123; Path=/; HttpOnly', 'theme=dark; Path=/; Max-Age=3600'] });
      return res.end();
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ cookie: req.headers.cookie ?? null }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  const tunnels: Array<{ target: string; auth: string | undefined }> = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    tunnels.push({ target: req.url ?? '', auth: req.headers['proxy-authorization'] });
    const [host, p] = (req.url ?? '').split(':');
    const up = connect(Number(p), host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  const proxyPort = (proxy.address() as { port: number }).port;

  const app = await launch();
  const { page } = app;
  let failed = false;
  const check = (name: string, ok: boolean, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failed = true;
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const dialog = page.getByRole('dialog');
  const shot = async (name: string) => {
    if (!out) return;
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      const box = await dialog.boundingBox();
      if (box) await page.screenshot({ path: join(out, `${name}-${scheme}.png`), clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 } });
    }
    await page.emulateMedia({ colorScheme: 'dark' });
  };

  try {
    await page.waitForTimeout(1500);
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    const ipc = (c: string, i: object = {}) => page.evaluate(([c, i]) => (window as unknown as W).volt[c as string]!(i as object), [c, i] as const);
    let n = 0;
    const send = async (path: string) =>
      (await ipc('request:send', {
        inFlightId: `net-${n++}`,
        request: { method: 'GET', url: `${base}${path}`, headers: {}, body: { type: 'none' }, timeoutMs: 5000, followRedirects: true, ignoreTlsErrors: false },
      })) as { ok: boolean; statusCode?: number; errorMessage?: string; body?: { text?: string } };

    const initial = (await ipc('network:get')) as { proxy: { mode: string; hasPassword: boolean }; cookiesEnabled: boolean };
    check('defaults: system proxy, cookies on', initial.proxy.mode === 'system' && initial.cookiesEnabled && !initial.proxy.hasPassword, JSON.stringify(initial));

    // Cookie jar: the login redirect sets cookies, the next hop and later sends carry them.
    const r1 = await send('/login');
    check('login redirect: the next hop already carries the cookies', r1.ok && seen.at(-1)?.cookie === 'sid=abc123; theme=dark', JSON.stringify(seen.at(-1)) + (r1.errorMessage ?? ''));
    await send('/me');
    check('a later request sends them too', seen.at(-1)?.cookie === 'sid=abc123; theme=dark');
    check('the system proxy setting does not break local requests', tunnels.length === 0);

    // Settings → Network
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await dialog.waitFor({ timeout: 4000 });
    await dialog.getByRole('tab', { name: 'Network' }).click();
    await dialog.getByTestId('cookie-list').waitFor();
    const list = await dialog.getByTestId('cookie-list').innerText();
    check('the cookie manager lists both cookies under their host', /127\.0\.0\.1/.test(list) && /sid/.test(list) && /theme/.test(list) && /Session/.test(list), list.replace(/\s+/g, ' '));
    await shot('network-system');

    // Custom proxy with credentials.
    await dialog.getByRole('radio', { name: /Custom proxy/ }).click();
    await page.locator('#proxy-url').fill(`127.0.0.1:${proxyPort}`);
    await page.locator('#proxy-username').fill('bob');
    await page.locator('#proxy-password').fill('s3cret');
    await page.locator('#proxy-bypass').fill('localhost');
    await shot('network-custom');
    await dialog.getByRole('button', { name: 'Save proxy settings' }).click();
    await dialog.getByText('Saved. It applies to the next request.').waitFor({ timeout: 4000 });
    check('the URL is normalized and the password field is emptied', (await page.locator('#proxy-url').inputValue()) === `http://127.0.0.1:${proxyPort}` && (await page.locator('#proxy-password').inputValue()) === '' && (await page.locator('#proxy-password').getAttribute('placeholder')) === 'Saved in the keychain');
    const stored = (await ipc('network:get')) as { proxy: Record<string, unknown> };
    check('the password is not returned to the page', !('password' in stored.proxy) && stored.proxy.hasPassword === true, JSON.stringify(stored.proxy));

    const r2 = await send('/me');
    check('the request goes through the proxy with its credentials', r2.ok && tunnels.length === 1 && tunnels[0]!.target === `127.0.0.1:${port}` && tunnels[0]!.auth === `Basic ${Buffer.from('bob:s3cret').toString('base64')}`, JSON.stringify(tunnels) + (r2.errorMessage ?? ''));
    tunnels.length = 0;
    await ipc('request:send', { inFlightId: 'net-bypass', request: { method: 'GET', url: `http://localhost:${port}/me`, headers: {}, body: { type: 'none' }, timeoutMs: 5000, followRedirects: true, ignoreTlsErrors: false } });
    check('a bypassed host connects directly', tunnels.length === 0);

    // A bad proxy URL is refused with a message.
    await page.locator('#proxy-url').fill('socks5://10.0.0.1:1080');
    await dialog.getByRole('button', { name: 'Save proxy settings' }).click();
    await dialog.getByText('Enter the proxy as host:port or an http(s):// URL.').waitFor({ timeout: 4000 });
    check('an unsupported proxy URL is refused', true);

    // No proxy.
    await dialog.getByRole('radio', { name: /No proxy/ }).click();
    await dialog.getByRole('button', { name: 'Save proxy settings' }).click();
    await page.waitForTimeout(500);
    tunnels.length = 0;
    await send('/me');
    check('No proxy connects directly', tunnels.length === 0);

    // Cookies off: nothing is sent; the stored cookies stay.
    await dialog.getByLabel(/Keep cookies and send them/).uncheck();
    await page.waitForTimeout(300);
    await send('/me');
    check('with cookies off nothing is sent', seen.at(-1)?.cookie === undefined, String(seen.at(-1)?.cookie));
    await dialog.getByLabel(/Keep cookies and send them/).check();
    await page.waitForTimeout(300);

    // Remove one cookie, then clear all.
    await dialog.getByRole('button', { name: 'Remove cookie theme' }).click({ force: true });
    await page.waitForTimeout(300);
    await send('/me');
    check('a removed cookie is no longer sent', seen.at(-1)?.cookie === 'sid=abc123', String(seen.at(-1)?.cookie));
    await dialog.getByRole('button', { name: 'Clear all' }).click();
    await page.getByRole('dialog', { name: 'Clear all cookies?' }).getByRole('button', { name: 'Clear cookies' }).click();
    await page.getByText('No cookies stored.').waitFor({ timeout: 4000 });
    await send('/me');
    check('Clear all empties the jar', seen.at(-1)?.cookie === undefined);
    check('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('script ran to the end', false, String(e).slice(0, 500));
    if (out) await page.screenshot({ path: join(out, 'failure.png') });
  } finally {
    await app.close();
    server.close();
    proxy.close();
    process.exit(failed ? 1 : 0);
  }
})();
