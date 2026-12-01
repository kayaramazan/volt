// F0.5 UI verification: P-02/P-03 (response viewer), P-05 (backdrop + GPU), P-06 (idle caret, status updates).
//   tsx test-ui/f05-ui.ts --part resp|auth --theme light|dark --out <dir> [--app-dir d]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { Page } from 'playwright-core';
import { dismissDialogs, launch, processTree, type LaunchedApp } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf } from './measure';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const part = arg('part', 'resp')!;
const theme = arg('theme', 'light')!;
const out = arg('out')!;
fs.mkdirSync(out, { recursive: true });
const log = (s: string) => console.log(`[${theme}] ${s}`);
const shot = async (page: Page, name: string) => { const p = path.join(out, `${theme}-${name}.png`); await page.screenshot({ path: p }); log(`shot ${p}`); };

function jsonBody(bytes: number): Buffer {
  const parts: string[] = []; let len = 2;
  for (let i = 0; len < bytes; i++) { const r = JSON.stringify({ id: 1_000_000_000_000 + i, name: `item ${i}`, tags: ['a', 'b'], score: i * 0.5, active: i % 2 === 0 }); parts.push(r); len += r.length + 1; }
  return Buffer.from(`[${parts.join(',')}]`);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function startMock() {
  const bodies: Record<string, [string, Buffer]> = {
    '/small': ['application/json', jsonBody(2_000)],
    '/900k': ['application/json', jsonBody(900 * 1024)],
    '/3mb': ['application/json', jsonBody(3 * 1024 * 1024)],
    '/img': ['image/png', PNG],
  };
  const srv = http.createServer((req, res) => {
    const b = bodies[(req.url ?? '').split('?')[0]!];
    if (!b) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': b[0], 'content-length': b[1].length }); res.end(b[1]);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, bodies, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

async function boot(app: LaunchedApp) {
  const { page } = app;
  await page.evaluate((t) => localStorage.setItem('volt:theme', JSON.stringify({ state: { pref: t }, version: 0 })), theme);
}
async function reloadReady(page: Page) {
  await page.reload();
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
  await dismissDialogs(page);
}
async function skipAuth(page: Page) {
  const offline = page.getByText('Continue offline');
  if (await offline.count()) { await offline.first().evaluate((el: HTMLElement) => el.click()); await sleep(800); }
  const skip = page.getByText('Skip and explore on my own');
  if (await skip.count()) await skip.first().evaluate((el: HTMLElement) => el.click());
  await sleep(500);
}
const effTheme = (page: Page) => page.evaluate(() => document.documentElement.className);

function fp(pid: number) { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } }
function gpuMB(app: LaunchedApp) {
  const rows = processTree(app.pid); const mp = mainPidOf(app.pid, rows);
  return rows.filter((p) => /--type=gpu-process/.test(p.command)).reduce((a, p) => a + fp(p.pid), 0) || rows.filter((p) => roleOf(p, mp) === 'gpu').reduce((a, p) => a + fp(p.pid), 0);
}

async function authPart() {
  const app = await launch();
  const { page } = app;
  try {
    await boot(app); await reloadReady(page);
    log(`html class: ${await effTheme(page)}`);
    const si = page.getByText('Sign in / Create account');
    if (await si.count()) await si.first().evaluate((el: HTMLElement) => el.click());
    await page.waitForSelector('input[placeholder="you@example.com"]');
    const email = page.locator('input[placeholder="you@example.com"]');
    log(`P-06 email focused at start: ${await email.evaluate((e) => e === document.activeElement)}`);
    await shot(page, 'p06-auth-focused');
    await sleep(36_000);
    log(`P-06 after 36 s active element: ${await page.evaluate(() => document.activeElement?.tagName)} (body = parked)`);
    await shot(page, 'p06-auth-parked');
    const text = 'first.last+tag@example.com';
    await page.keyboard.type(text, { delay: 0 });
    const val = await email.inputValue();
    log(`P-06 typed=${JSON.stringify(text)} value=${JSON.stringify(val)} equal=${val === text}`);
    await shot(page, 'p06-auth-typed');
    // second park cycle: type a single char right after a park, via fast burst
    await email.fill(''); await sleep(31_000);
    await page.keyboard.type('x@y.zz', { delay: 0 });
    const v2 = await email.inputValue(); log(`P-06 second cycle value=${JSON.stringify(v2)} equal=${v2 === 'x@y.zz'}`);

    await skipAuth(page);
    await shot(page, 'main-offline');
    // Mock status live update
    const ind = () => page.locator('button', { hasText: /Mocks/ }).first();
    log(`mock indicator before: ${await ind().innerText()}`);
    await ind().evaluate((el: HTMLElement) => el.click());
    await page.waitForSelector('[role="dialog"]');
    await sleep(300); await shot(page, 'p06-mock-modal-stopped');
    await page.getByRole('button', { name: /Start/ }).first().evaluate((el: HTMLElement) => el.click());
    await sleep(1200);
    log(`mock modal after Start: ${(await page.locator('[role="dialog"]').innerText()).replace(/\n+/g, ' | ').slice(0, 200)}`);
    await shot(page, 'p06-mock-modal-running');
    await page.keyboard.press('Escape'); await sleep(400);
    log(`mock indicator after start (no reload): ${await ind().innerText()}`);
    await shot(page, 'p06-mock-indicator-running');
    await ind().evaluate((el: HTMLElement) => el.click()); await page.waitForSelector('[role="dialog"]');
    await page.getByRole('button', { name: /Stop/ }).first().evaluate((el: HTMLElement) => el.click());
    await sleep(1200); await page.keyboard.press('Escape'); await sleep(400);
    log(`mock indicator after stop (no reload): ${await ind().innerText()}`);
    await shot(page, 'p06-mock-indicator-stopped');
    log(`sync indicator: ${await page.locator('[title^="Working offline"]').count() ? 'Offline indicator present' : 'missing'}`);

    // P-05
    await dismissDialogs(page);
    await page.evaluate(async () => { const v = (window as any).volt; const ws = await v['workspace:list']({}); if (!ws.personal.length) await v['workspace:create']({ name: 'UI' }); });
    await reloadReady(page); await skipAuth(page); await sleep(3000);
    const idle = gpuMB(app); log(`P-05 GPU idle: ${idle} MB`);
    await page.locator('[title="Manage environments"]').evaluate((el: HTMLElement) => el.click());
    await page.waitForSelector('[role="dialog"]'); await sleep(2500);
    const open = gpuMB(app); log(`P-05 GPU with Environments modal open: ${open} MB (delta ${(open - idle).toFixed(1)})`);
    const ov = await page.evaluate(() => { const o = document.querySelector('[data-state="open"].fixed, [role="dialog"]')?.previousElementSibling as HTMLElement | null; const all = [...document.querySelectorAll<HTMLElement>('body *')].filter((e) => getComputedStyle(e).position === 'fixed' && (getComputedStyle(e).backgroundColor.startsWith('rgba(0, 0, 0'))); return all.map((e) => ({ bg: getComputedStyle(e).backgroundColor, bf: getComputedStyle(e).backdropFilter || getComputedStyle(e).webkitBackdropFilter })); });
    log(`P-05 overlay styles: ${JSON.stringify(ov)}`);
    await shot(page, 'p05-environments-modal');
    await page.keyboard.press('Escape'); await sleep(500);
    log(`P-05 overlay nodes after close: ${await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length)}`);
    await page.keyboard.press('Meta+k'); await sleep(600);
    const pal = await page.evaluate(() => { const o = document.querySelector('[cmdk-overlay]') as HTMLElement | null; return o ? { bg: getComputedStyle(o).backgroundColor, bf: getComputedStyle(o).backdropFilter } : null; });
    log(`P-05 palette overlay: ${JSON.stringify(pal)}`);
    await shot(page, 'p05-command-palette');
    await page.keyboard.press('Escape'); await sleep(400);
    log(`P-05 palette overlay after close: ${await page.evaluate(() => document.querySelectorAll('[cmdk-overlay]').length)}`);
    // 10 open/close cycles
    const samples: number[] = [];
    for (let i = 0; i < 10; i++) {
      await page.locator('[title="Manage environments"]').evaluate((el: HTMLElement) => el.click());
      await page.waitForSelector('[role="dialog"]'); await sleep(700);
      await page.keyboard.press('Escape'); await sleep(500);
      if (i % 3 === 2 || i === 9) samples.push(gpuMB(app));
    }
    await sleep(3000); log(`P-05 GPU after 10 open/close: ${gpuMB(app)} MB (samples ${samples.join(',')}) idle was ${idle}`);
  } finally { await app.close(); }
}

async function respPart() {
  const mock = await startMock();
  const app = await launch();
  const { page } = app;
  const names: Array<[string, string]> = [['T01 small', 'small'], ['T02 900k', '900k'], ['T03 big', '3mb'], ['T04 img', 'img']];
  for (let i = 1; i <= 26; i++) names.push([`E${String(i).padStart(2, '0')} big`, '3mb']);
  try {
    await boot(app); await reloadReady(page);
    await skipAuth(page);
    await page.evaluate(async ({ base, names }) => {
      const v = (window as any).volt; const ws = await v['workspace:list']({});
      const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'UI' })).id;
      for (const [name, p] of names) await v['apiRequest:create']({ workspaceId: id, collectionId: null, name, method: 'GET', url: `${base}/${p}` });
    }, { base: mock.url, names });
    await reloadReady(page); await skipAuth(page);
    await page.getByText('T01 small', { exact: true }).first().waitFor({ timeout: 15_000 });
    log(`html class ${await effTheme(page)}`);
    const open = async (n: string) => { await page.getByText(n, { exact: true }).first().evaluate((el: HTMLElement) => el.click()); await sleep(200); };
    const send = async () => { await page.keyboard.press('Meta+Enter'); await sleep(400); await page.waitForFunction(() => !document.querySelector('.volt-indeterminate-bar'), undefined, { timeout: 60_000 }); await sleep(600); };
    const bodyTab = async () => { const t = page.getByRole('tab', { name: /^Body/ }).or(page.getByText('Body', { exact: true })); await t.first().evaluate((el: HTMLElement) => el.click()).catch(() => {}); await sleep(200); };

    // ---- P-03 small
    await open('T01 small'); await send(); await bodyTab(); await shot(page, 'p03-small-json');
    await open('T02 900k'); await send(); await bodyTab(); await shot(page, 'p03-900k-json');
    log(`P-03 900k notice present: ${await page.getByText(/Large response/).count()} (expect 0)`);
    // P-02a: switch away/back with loading observer
    await page.evaluate(() => {
      (window as any).__seen = []; new MutationObserver(() => {
        const el = [...document.querySelectorAll('p')].find((p) => p.textContent === 'Loading response body…');
        if (el) { const r = el.parentElement!.parentElement!.getBoundingClientRect(); (window as any).__seen.push({ t: performance.now(), h: Math.round(r.height), top: Math.round(r.top) }); }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await open('T01 small'); await sleep(50); await shot(page, 'p02a-restored-small'); await sleep(500);
    const seen = await page.evaluate(() => (window as any).__seen);
    const edH = await page.evaluate(() => { const e = document.querySelector('.cm-editor') as HTMLElement | null; const r = e?.parentElement?.getBoundingClientRect(); return r ? { h: Math.round(r.height), top: Math.round(r.top) } : null; });
    log(`P-02a loading placeholder box samples: ${JSON.stringify(seen.slice(0, 3))} editor box: ${JSON.stringify(edH)}`);
    await shot(page, 'p02a-restored-small-after');
    await open('T02 900k'); await sleep(700); await shot(page, 'p02a-restored-900k');

    // ---- image
    await open('T04 img'); await send(); await bodyTab(); await sleep(400);
    log(`P-03 image <img> count: ${await page.locator('img[src^="blob:"]').count()}`);
    await shot(page, 'p03-image-preview');

    // ---- big first send (P-03 large, before eviction)
    await open('T03 big'); await send(); await bodyTab();
    const notice = await page.getByText(/Large response/).count();
    log(`P-03 large notice present: ${notice}; text: ${await page.getByText(/Large response/).first().innerText().catch(() => '-')}`);
    await shot(page, 'p03-large-plain');
    const mb = mock.bodies['/3mb']![1];
    // Copy on plain
    await page.getByTitle('Copy the body as currently displayed').first().evaluate((el: HTMLElement) => el.click()); await sleep(800);
    const clip = (execFileSync('bash', ['-c', 'pbpaste | wc -c'], { encoding: 'utf8' })).trim();
    log(`P-03 Copy (plain) clipboard bytes=${clip} mock bytes=${mb.length}`);
    // Format anyway via keyboard
    const fa = page.getByRole('button', { name: 'Format anyway' });
    await fa.focus(); log(`P-03 Format anyway focusable: ${await fa.evaluate((e) => e === document.activeElement)}`);
    await page.keyboard.press('Enter'); await sleep(300); await shot(page, 'p03-formatting-in-progress');
    await page.getByText('Formatting enabled for this response.').waitFor({ timeout: 60_000 }); await sleep(1500);
    log(`P-03 formatted: cm-lines=${await page.locator('.cm-line').count()} first="${(await page.locator('.cm-line').first().innerText()).slice(0, 40)}"`);
    await shot(page, 'p03-formatted');
    await page.getByTitle('Copy the body as currently displayed').first().evaluate((el: HTMLElement) => el.click()); await sleep(800);
    log(`P-03 Copy (formatted) clipboard bytes=${(execFileSync('bash', ['-c', 'pbpaste | wc -c'], { encoding: 'utf8' })).trim()} (original ${mb.length})`);
    const pt = page.getByRole('button', { name: 'Plain text' }); await pt.focus(); await page.keyboard.press('Space'); await sleep(1500);
    log(`P-03 reverted: Format anyway visible=${await page.getByRole('button', { name: 'Format anyway' }).count()}`);
    await shot(page, 'p03-reverted-plain');
    // Save via native dialog (osascript)
    const saveTo = path.join(out, `${theme}-saved-body.json`); fs.rmSync(saveTo, { force: true });
    const savePromise = page.getByTitle('Save response body to a file').first().evaluate((el: HTMLElement) => el.click());
    await sleep(1500);
    try {
      execFileSync('osascript', ['-e', 'tell application "System Events" to keystroke "g" using {command down, shift down}', '-e', 'delay 0.7', '-e', `tell application "System Events" to keystroke "${saveTo}"`, '-e', 'delay 0.5', '-e', 'tell application "System Events" to key code 36', '-e', 'delay 0.7', '-e', 'tell application "System Events" to key code 36'], { timeout: 15000 });
    } catch (e) { log(`osascript failed: ${(e as Error).message.slice(0, 120)}`); }
    await sleep(1500); await savePromise.catch(() => {});
    log(`P-03 Save file bytes=${fs.existsSync(saveTo) ? fs.statSync(saveTo).size : 'NOT WRITTEN'} mock=${mb.length}`);
    await page.keyboard.press('Escape');

    // ---- P-02b eviction
    for (let i = 1; i <= 26; i++) { await open(`E${String(i).padStart(2, '0')} big`); await send(); }
    log('P-02b sent 26 big responses');
    await open('T03 big'); await sleep(150); await shot(page, 'p02b-evicted-immediate'); await sleep(900);
    const txt = await page.locator('body').innerText();
    log(`P-02b has "Body not stored": ${/Body not stored/.test(txt)}; has "Loading": ${/Loading response body/.test(txt)}`);
    const m = txt.match(/Body not stored[^\n]*/); log(`P-02b message: ${m?.[0]}`);
    log(`P-02b focused element: ${await page.evaluate(() => document.activeElement?.textContent?.trim())}`);
    await shot(page, 'p02b-evicted');
    log(`P-02b status bar shows: ${(await page.locator('text=/200/').first().innerText().catch(() => 'none'))}`);
    const dis = await page.evaluate(() => ['Save response body to a file', 'Copy the body as currently displayed'].map((t) => { const b = document.querySelector(`[title="${t}"]`) as HTMLButtonElement | null; return b ? `${t}: disabled=${b.disabled}` : `${t}: not rendered`; }));
    log(`P-02b toolbar: ${dis.join('; ')}`);
    for (const tab of ['Headers', 'Timing']) { await page.getByText(tab, { exact: true }).first().evaluate((el: HTMLElement) => el.click()).catch(() => {}); await sleep(300); await shot(page, `p02b-tab-${tab}`); }
    await bodyTab(); await sleep(400);
    log(`P-02b focus after returning to Body tab: ${await page.evaluate(() => document.activeElement?.textContent?.trim())}`);
    // Send again via Enter
    await page.keyboard.press('Enter'); await sleep(500);
    await page.waitForFunction(() => !document.querySelector('.volt-indeterminate-bar'), undefined, { timeout: 60_000 }); await sleep(1000);
    log(`P-02b after Enter on Send again: notice gone=${!(await page.locator('body').innerText()).includes('Body not stored')}, large notice=${await page.getByText(/Large response/).count()}`);
    await shot(page, 'p02b-after-send-again');
    // evict again and test Space + Tab reachability
    for (let i = 1; i <= 26; i++) { await open(`E${String(i).padStart(2, '0')} big`); await send(); }
    await open('T03 big'); await sleep(1000);
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    let reached = false; for (let i = 0; i < 250 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Send again'); }
    log(`P-02b Send again reachable by Tab: ${reached}`);
    await page.keyboard.press('Space'); await sleep(500);
    await page.waitForFunction(() => !document.querySelector('.volt-indeterminate-bar'), undefined, { timeout: 60_000 }); await sleep(1000);
    log(`P-02b Space activated: body restored=${!(await page.locator('body').innerText()).includes('Body not stored')}`);
    // Tab reachability of Format anyway / Plain text
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    let r2 = false; for (let i = 0; i < 250 && !r2; i++) { await page.keyboard.press('Tab'); r2 = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Format anyway'); }
    log(`P-03 Format anyway reachable by Tab: ${r2}`);
    await page.keyboard.press('Space'); await page.getByText('Formatting enabled for this response.').waitFor({ timeout: 60_000 }).catch(() => {});
    await sleep(1000);
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    let r3 = false; for (let i = 0; i < 250 && !r3; i++) { await page.keyboard.press('Tab'); r3 = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Plain text'); }
    log(`P-03 Plain text reachable by Tab: ${r3}`);
    await page.keyboard.press('Enter'); await sleep(1200);
    log(`P-03 Enter on Plain text reverted: ${await page.getByRole('button', { name: 'Format anyway' }).count() === 1}`);
  } finally { await app.close(); await mock.close(); }
}

(part === 'auth' ? authPart() : respPart()).catch((e) => { console.error(e); process.exit(1); });
