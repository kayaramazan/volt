import path from 'node:path';
import './guide-env';
import './f4-env';
import fs from 'node:fs';
import { chromium, type Page } from 'playwright-core';
export * from './f4-lib';
import { connect as c4, setTheme, sleep } from './f4-lib';
export const OUT = path.resolve(__dirname, '../../web/public/guide');
export async function gconnect(w: 'A' | 'B' | 'C' = 'A') {
  const { page, browser } = await c4(w);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  return { page, browser, cdp };
}
/** screenshot to OUT/name.png; clip to selector (with padding) when given */
export async function snap(page: Page, name: string, sel?: string, pad = 0) {
  const p = `${OUT}/${name}.png`;
  if (sel) {
    const box = await page.locator(sel).first().boundingBox(); if (!box) throw new Error('no box ' + sel);
    const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
    await page.screenshot({ path: p, clip: { x, y, width: Math.min(1280 - x, box.width + pad * 2), height: Math.min(800 - y, box.height + pad * 2) } });
  } else await page.screenshot({ path: p });
  console.log('shot', name, fs.statSync(p).size);
  return p;
}
export const dark = (page: Page) => setTheme(page, 'dark');
export const press = (page: Page, sel: string, re?: string) => page.evaluate(([s, r]) => { const els = [...document.querySelectorAll(s as string)] as HTMLElement[]; const e = r ? els.find((x) => new RegExp(r as string).test(x.innerText || x.title || x.getAttribute('aria-label') || '')) : els[0]; if (!e) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }; e.dispatchEvent(new PointerEvent('pointerdown', o)); e.dispatchEvent(new MouseEvent('mousedown', o)); e.dispatchEvent(new PointerEvent('pointerup', o)); e.dispatchEvent(new MouseEvent('mouseup', o)); e.click(); return true; }, [sel, re ?? ''] as const);
export const body = (page: Page) => page.evaluate(() => document.body.innerText);
export { sleep };
/** cosmetic: show api.example.com instead of the local stand-in in the DOM before a screenshot */
export const mask = (page: Page) => page.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n: Node | null; while ((n = w.nextNode())) { const t = n.nodeValue ?? ''; if (t.includes('127.0.0.1')) n.nodeValue = t.replace(/https?:\/\/127\.0\.0\.1:9477/g, 'https://api.example.com').replace(/127\.0\.0\.1:9477/g, 'api.example.com').replace(/127\.0\.0\.1/g, 'localhost'); } document.querySelectorAll('input,textarea').forEach((e: any) => { if (e.value?.includes('127.0.0.1:9477')) e.value = e.value.replace(/http:\/\/127\.0\.0\.1:9477/g, 'https://api.example.com'); }); });
