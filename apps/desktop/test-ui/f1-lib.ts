import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
export const SCRATCH = process.env.F1_SCRATCH ?? '/private/tmp/claude-501/-Users-ramazan-kaya-Downloads-volt/ef94fb9a-09e5-4535-817c-e19fba7ebef2/scratchpad';
export const state = () => JSON.parse(fs.readFileSync(path.join(SCRATCH, 'state.json'), 'utf8'));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const PORTS = { A: 9401, B: 9402, C: 9403 } as const;
export async function connect(who: keyof typeof PORTS) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORTS[who]}`);
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('file:') || p.url().startsWith('http'))!;
  return { browser, page };
}
export const volt = (page: Page, ch: string, input: unknown = {}) =>
  page.evaluate(async ([c, i]) => { try { return { ok: true, v: await (window as any).volt[c as string](i) }; } catch (e: any) { return { ok: false, err: String(e?.message ?? e) }; } }, [ch, input] as const);
export async function setTheme(page: Page, t: 'light' | 'dark') {
  await page.evaluate((x) => localStorage.setItem('volt:theme', JSON.stringify({ state: { pref: x }, version: 0 })), t);
  await page.reload(); await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
  await sleep(800); await page.keyboard.press('Escape').catch(() => {});
}
export const shotDir = (sub: string) => { const d = path.join(SCRATCH, 'shots', sub); fs.mkdirSync(d, { recursive: true }); return d; };
export const click = (page: Page, sel: string) => page.locator(sel).first().evaluate((e: HTMLElement) => e.click());
export const psql = (sql: string) => {
  const { execFileSync } = require('node:child_process');
  const name = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').find((n: string) => n.startsWith('volt-test-pg-'));
  return execFileSync('docker', ['exec', name, 'psql', '-U', 'volt', '-d', 'volt_test', '-At', '-c', sql], { encoding: 'utf8' });
};
export async function openTeams(page: Page) {
  await page.keyboard.press('Escape').catch(() => {}); await sleep(200);
  await click(page, 'button[title="Settings"]'); await sleep(500);
  await page.getByText('Manage teams').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
}
export async function api(method: string, p: string, token: string, body?: unknown) {
  const r = await fetch(`${state().api}/api${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}

export async function realClick(page: Page, loc: import('playwright-core').Locator) {
  await loc.first().evaluate((e: HTMLElement) => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) e.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, { bubbles: true, cancelable: true, button: 0, view: window })); });
}
