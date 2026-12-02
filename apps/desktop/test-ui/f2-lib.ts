import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
export const SCRATCH = process.env.F2_SCRATCH ?? '/private/tmp/claude-501/-Users-ramazan-kaya-Downloads-volt/ef94fb9a-09e5-4535-817c-e19fba7ebef2/scratchpad/f2ui';
export const env = () => JSON.parse(fs.readFileSync(path.join(SCRATCH, 'f2-env.json'), 'utf8'));
export const st = () => JSON.parse(fs.readFileSync(path.join(SCRATCH, 'state.json'), 'utf8'));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const PORTS = { A: 9441, B: 9442, C: 9443, D: 9444, E: 9445 } as const;
export type Who = keyof typeof PORTS;
export async function connect(who: Who) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORTS[who]}`);
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('file:') || p.url().startsWith('http'))!;
  return { browser, page };
}
export const shot = async (page: Page, name: string) => { const d = path.join(SCRATCH, 'shots'); fs.mkdirSync(d, { recursive: true }); const p = path.join(d, name + '.png'); await page.screenshot({ path: p }); return p; };
export async function setTheme(page: Page, t: 'light' | 'dark') {
  await page.evaluate((x) => localStorage.setItem('volt:theme', JSON.stringify({ state: { pref: x }, version: 0 })), t);
  await page.reload(); await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
  await sleep(800); await page.keyboard.press('Escape').catch(() => {});
}
export const text = (page: Page) => page.evaluate(() => document.body.innerText);
export const clickText = (page: Page, re: RegExp, sel = 'button') => page.locator(sel).filter({ hasText: re }).first().evaluate((e: HTMLElement) => e.click());
export async function api(method: string, p: string, token: string | undefined, body?: unknown, base?: string) {
  const r = await fetch(`${base ?? st().api}/api${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
export async function login(page: Page, email: string, pw: string) {
  await page.waitForSelector('input[type="email"], input[placeholder*="mail" i]', { timeout: 15000 });
  await page.locator('input[type="email"], input[placeholder*="mail" i]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(pw);
  await page.keyboard.press('Enter'); await sleep(2500);
}
export const openSettings = async (page: Page) => { await page.keyboard.press('Escape').catch(() => {}); await sleep(200); await page.locator('button[title="Settings"]').first().evaluate((e: HTMLElement) => e.click()); await sleep(500); };
export async function openTeams(page: Page) {
  await openSettings(page);
  await page.getByText('Manage teams').first().evaluate((e: HTMLElement) => e.click()); await sleep(700);
}
import { spawn } from 'node:child_process';
/** Deliver a volt:// link to the running instance that owns <who>'s user-data dir (second-instance argv). */
export async function deepLink(who: Who, url: string) {
  const bin = path.resolve(__dirname, '..', 'node_modules', '.bin', 'electron');
  const c = spawn(bin, ['.', url], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, VOLT_USER_DATA_DIR: `${SCRATCH}/ud-${who}`, VOLT_MCP_PORT: '0' }, stdio: 'ignore', detached: true });
  c.unref(); await sleep(2500);
}
