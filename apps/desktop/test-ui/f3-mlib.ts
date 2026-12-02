// F3b helpers: folder menu, mocks dialog, mock server HTTP
import type { Page } from 'playwright-core';
import { sleep, shot, text } from './f3-lib';
export async function openFolderMenu(p: Page, name = 'Col') {
  await p.keyboard.press('Escape').catch(() => {}); await sleep(150);
  const ok = await p.evaluate((n) => {
    const bs = [...document.querySelectorAll('button[aria-haspopup="menu"]')] as HTMLElement[];
    const row = bs.find((b) => { let e: HTMLElement | null = b.parentElement; for (let i = 0; i < 3 && e; i++, e = e.parentElement) { const t = e.innerText.trim(); if (t && t.split('\n')[0].trim() === n && !/Req /.test(t)) return true; if (t) return false; } return false; });
    if (!row) return false;
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true })); return true; }, name);
  await sleep(350); return ok;
}
export const menuItems = (p: Page) => p.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].map((e) => (e as HTMLElement).innerText.trim()));
export async function openMocks(p: Page, name = 'Col') {
  if (!(await openFolderMenu(p, name))) throw new Error('no folder menu button');
  await p.locator('[role=menuitem]').filter({ hasText: /^Mocks…/ }).first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
}
export const dlgText = (p: Page) => p.evaluate(() => (document.querySelector('[role=dialog]') as HTMLElement | null)?.innerText ?? '');
export async function get(port: number, path: string) { try { const r = await fetch(`http://127.0.0.1:${port}${path}`); return { s: r.status, b: (await r.text()).slice(0, 120) }; } catch (e: any) { return { s: 0, b: String(e.message) }; } }
export async function openSettings(p: Page) { await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement; b.click(); }); await sleep(600); }
export async function selectBoard(p: Page, name: string) {
  await p.evaluate(() => (document.querySelector('button[title^="Switch chain"]') as HTMLElement).click()); await sleep(250);
  const ok = await p.evaluate((n) => { const items = [...document.querySelectorAll('[data-radix-popper-content-wrapper] button.text-left')] as HTMLElement[]; const b = items.find((x) => x.innerText.trim().split('\n')[0].trim() === n); if (!b) return false; b.click(); return true; }, name);
  await sleep(500); return ok;
}
export const boardHeader = (p: Page) => p.evaluate(() => (document.querySelector('button[title^="Switch chain"]') as HTMLElement | null)?.innerText.trim() ?? '');
