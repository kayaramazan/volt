// Collection runner: run a folder against a local server, check tests,
// data-file iterations, bail and the report.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/runner-smoke.ts [out-dir]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './launcher';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electronPath = require('electron') as unknown as string;

type W = { volt: Record<string, (i: object) => Promise<unknown>> };

(async () => {
  const out = process.argv[2];
  if (out) mkdirSync(out, { recursive: true });

  const seen: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push(`${req.method} ${req.url} ${body}`);
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/login')) return res.end(JSON.stringify({ token: 'tok-' + (JSON.parse(body || '{}').user ?? 'x') }));
      if (req.url?.startsWith('/me')) return res.end(JSON.stringify({ auth: req.headers.authorization ?? null }));
      if (req.url?.startsWith('/slow')) return void setTimeout(() => res.end('{}'), 4000);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'boom' }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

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
    const ws = ((await ipc('workspace:list')) as { personal: Array<{ id: string }> }).personal[0]!;
    const folder = (await ipc('collection:create', { workspaceId: ws.id, parentId: null, name: 'Billing' })) as { id: string };
    const sub = (await ipc('collection:create', { workspaceId: ws.id, parentId: folder.id, name: 'Auth' })) as { id: string };
    const mk = (o: object) => ipc('apiRequest:create', { workspaceId: ws.id, method: 'GET', ...o });
    await mk({
      collectionId: sub.id, name: 'Login', method: 'POST', url: `${base}/login`, sortOrder: 0,
      body: { type: 'raw', language: 'json', content: '{"user":"{{user}}"}' },
      postResponseScript: `pm.test('returns a token', () => pm.expect(pm.response.json().token).to.be.a('string'));
pm.globals.set('token', pm.response.json().token);
pm.test('row is visible to scripts', () => pm.expect(String(pm.iterationData.get('user') ?? '')).to.equal(pm.variables.get('user') ?? ''));`,
    });
    await mk({
      collectionId: folder.id, name: 'Me', url: `${base}/me`, sortOrder: 0,
      headers: [{ id: 'h1', key: 'Authorization', value: 'Bearer {{token}}', enabled: true }],
      postResponseScript: `pm.test('sends the token from Login', () => pm.expect(pm.response.json().auth).to.match(/^Bearer tok-/));`,
    });
    await mk({
      collectionId: folder.id, name: 'Broken', url: `${base}/broken`, sortOrder: 1,
      postResponseScript: `pm.test('status is 200', () => pm.response.to.have.status(200));`,
    });
    await page.reload();
    await page.waitForTimeout(1500);

    const row = page.locator('div.group', { hasText: /^Billing/ }).first();
    const openRunner = async () => {
      await row.hover();
      await row.getByRole('button', { name: 'More actions' }).click({ force: true });
      await page.getByRole('menuitem', { name: 'Run folder…' }).click();
      await dialog.waitFor();
      await page.waitForTimeout(400);
    };
    await openRunner();
    check('lists the three requests, sub-folder first', (await dialog.locator('label:has(input[type=checkbox]) span.text-13').allInnerTexts()).join(',') === 'Login,Me,Broken');
    await shot('setup');

    // Plain run: Login sets the token, Me uses it, Broken fails its test.
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Done' }).waitFor({ timeout: 20000 });
    const stats = async () => (await dialog.getByTestId('runner-summary').innerText()).replace(/\s+/g, ' ');
    check('2 of 3 requests pass', /Requests 2\/3 1 failed/i.test(await stats()), await stats());
    check('3 of 4 tests pass', /Tests 3\/4 1 failed/i.test(await stats()));
    check('the failed request is open with its reason', (await dialog.getByText(/expected .*500.* 200|status code 200|200/).count()) > 0 && (await dialog.getByText('status is 200').count()) === 1);
    check('requests were sent in order', seen.map((s) => s.split(' ')[1]).join(',') === '/login,/me,/broken', seen.join(' | '));
    await shot('results');

    // Data file: two rows → two iterations, {{user}} from each row.
    seen.length = 0;
    await dialog.getByRole('button', { name: 'Run again' }).click();
    const csv = join(tmpdir(), `chita-runner-${Date.now()}.csv`);
    writeFileSync(csv, 'user\nayse\n"kaya, r"\n');
    await dialog.locator('input[type=file]').setInputFiles(csv);
    await page.waitForTimeout(300);
    check('data file sets the iterations to its rows', (await page.locator('#runner-iterations').inputValue()) === '2' && (await dialog.getByText('2 rows').count()) === 1);
    await shot('setup-data');
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Done' }).waitFor({ timeout: 20000 });
    const logins = seen.filter((s) => s.includes('/login')).map((s) => s.split(' ').slice(2).join(' '));
    check('each iteration sends its own row', logins.join('|') === '{"user":"ayse"}|{"user":"kaya, r"}', logins.join('|'));
    check('6 requests over 2 iterations', /Requests 4\/6 2 failed/i.test(await stats()) && (await dialog.getByText('Iteration 2').count()) === 1, await stats());
    await shot('results-data');

    // Bail: only Broken selected first → stop after the first failure.
    seen.length = 0;
    await dialog.getByRole('button', { name: 'Run again' }).click();
    await dialog.getByRole('button', { name: 'Remove data file' }).click();
    await dialog.getByLabel('Stop at the first failure').check();
    await dialog.locator('label', { hasText: 'Login' }).locator('input').uncheck();
    await dialog.locator('label', { hasText: /^GETMe/ }).locator('input').uncheck();
    await page.locator('#runner-iterations').fill('3');
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Done' }).waitFor({ timeout: 20000 });
    check('bail stops after the first failed request', seen.length === 1 && /stopped early/i.test(await stats()), `${seen.length} sent; ${await stats()}`);

    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.waitForTimeout(300);
    check('Done closes the dialog', (await dialog.count()) === 0);

    // Stop: a slow request is cancelled and the run ends.
    await mk({ collectionId: folder.id, name: 'Slow', url: `${base}/slow`, sortOrder: -1 });
    await page.reload();
    await page.waitForTimeout(1500);
    seen.length = 0;
    await openRunner();
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Stop' }).waitFor();
    await page.waitForTimeout(1200); // Login done, Slow in flight
    const t0 = Date.now();
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await dialog.getByRole('button', { name: 'Done' }).waitFor({ timeout: 8000 });
    check('Stop cancels the request in flight and ends the run', Date.now() - t0 < 2500 && !seen.some((s) => s.includes('/me')), `${Date.now() - t0}ms; ${seen.map((s) => s.split(' ')[1]).join(',')}`);
    check('no page errors', errors.length === 0, errors.join(' | '));

    // CLI: the same folder from the same database (`pnpm --filter @volt/cli build` first),
    // while the app is open, as a user would run it.
    await ipc('apiRequest:delete', { id: ((await ipc('apiRequest:list', { workspaceId: ws.id })) as Array<{ id: string; name: string }>).find((r) => r.name === 'Slow')!.id });
    await dialog.getByRole('button', { name: 'Done' }).click();
    // Async: the test server above lives in this process and must keep answering.
    const cli = (args: string[]) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
        // Electron as Node: in this repo better-sqlite3 is built for Electron's ABI.
        const p = spawn(electronPath, [join(__dirname, '../../cli/dist/index.js'), ...args], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VOLT_USER_DATA: app.userDataDir },
        });
        let stdout = '';
        let stderr = '';
        p.stdout.on('data', (d) => (stdout += d));
        p.stderr.on('data', (d) => (stderr += d));
        p.on('close', (status) => resolve({ status, stdout, stderr }));
      });
    seen.length = 0;
    const junit = join(tmpdir(), `chita-junit-${Date.now()}.xml`);
    const r1 = await cli(['run', 'Billing', '--junit', junit]);
    check('cli: exit code 1 when a test fails', r1.status === 1, `status ${r1.status} ${r1.stderr.slice(0, 300)}`);
    check('cli: same order and token passed on', seen.map((x) => x.split(' ')[1]).join(',') === '/login,/me,/broken' && /✓ GET +Me +200/.test(r1.stdout), r1.stdout);
    check('cli: failed test is printed with its reason', /✗ status is 200: expected response to have status code 200 but got 500/.test(r1.stdout));
    check('cli: summary line', /3 requests, 1 failed · 4 tests, 1 failed/.test(r1.stdout), r1.stdout.split('\n').slice(-2).join(' '));
    const xml = readFileSync(junit, 'utf-8');
    check('cli: JUnit report written', xml.includes('tests="4" failures="1" errors="0"') && xml.includes('<testsuite name="Auth / Login"'));
    seen.length = 0;
    const r2 = await cli(['run', 'Billing/Auth', '--data', csv, '--json']);
    const j = JSON.parse(r2.stdout || '{}') as { summary?: { requests: number; ok: boolean; iterations: number } };
    check('cli: sub-folder with a data file passes with exit 0', r2.status === 0 && j.summary?.requests === 2 && j.summary.ok && j.summary.iterations === 2, r2.stdout.slice(0, 200) + r2.stderr.slice(0, 200));
    check('cli: each iteration sends its row', seen.map((x) => x.split(' ').slice(2).join(' ')).join('|') === '{"user":"ayse"}|{"user":"kaya, r"}', seen.join('|'));
    // `send` goes through the same path: globals written by the app's run, scripts and tests.
    const s1 = await cli(['send', 'Billing/Me', '--body-only']);
    check('cli send: uses the saved global and passes its test', s1.status === 0 && /"auth":"Bearer tok-/.test(s1.stdout), s1.stdout + s1.stderr);
    const s2 = await cli(['send', 'Broken']);
    check('cli send: a failed test is printed and exits 1', s2.status === 1 && /✗ status is 200/.test(s2.stderr), s2.stderr);
    const r3 = await cli(['run', 'Nope']);
    check('cli: unknown folder is a usage error', r3.status === 2 && /No folder "Nope"/.test(r3.stderr), r3.stderr);
    const r4 = await cli(['run', 'Billing', '--bail', '--fail-on-status', '-n', '2']);
    check('cli: --bail stops at the first failure', /stopped at the first failure/.test(r4.stdout) && r4.status === 1, r4.stdout.split('\n').slice(-2).join(' '));
  } catch (e) {
    check('script ran to the end', false, String(e).slice(0, 500));
    if (out) await page.screenshot({ path: join(out, 'failure.png') });
  } finally {
    await app.close();
    server.close();
    process.exit(failed ? 1 : 0);
  }
})();
