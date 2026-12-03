// F3 UI test helpers: re-use f2-lib (set F2_SCRATCH to the f3 scratch dir). Own ports so stale F2 apps never collide.
import './f4-env';
import { chromium, type Page } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './launcher';
import { SCRATCH, sleep, st, env, text, api, shot as _shot } from './f2-lib';
export { SCRATCH, sleep, st, env, text, api };
export const PORTS = { A: 9561, B: 9562, C: 9563, U: 9564 } as const;
export const PROXY = { A: 9581, B: 9582, C: 9583, U: 9584 } as const;
export const setOffline = (w: Who, off: boolean) => { const f = `${SCRATCH}/flag-${w}.off`; if (off) fs.writeFileSync(f, '1'); else fs.rmSync(f, { force: true }); };
export type Who = keyof typeof PORTS;
export const dirOf = (w: Who) => `${SCRATCH}/ud-${w}`;
export async function start(w: Who, extraEnv: Record<string, string> = {}) {
  fs.mkdirSync(dirOf(w), { recursive: true });
  const e = env();
  const app = await launch({ userDataDir: dirOf(w), port: PORTS[w], env: { VOLT_API_URL: process.env.F3_DIRECT ? e.plain : `http://127.0.0.1:${PROXY[w]}`, ...extraEnv } });
  await app.browser.close().catch(() => {});
  return app.pid;
}
export function stopApp(w: Who) {
  const { execSync } = require('node:child_process');
  try { execSync(`pkill -f "remote-debugging-port=${PORTS[w]}"`); } catch {}
}
export async function connect(w: Who) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORTS[w]}`);
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('file:') || p.url().startsWith('http'))!;
  await page.evaluate('window.__name = (f) => f');
  return { browser, page };
}
export const shot = async (page: Page, name: string) => { const d = path.join(SCRATCH, 'shots'); fs.mkdirSync(d, { recursive: true }); const p = path.join(d, name + '.png'); await page.screenshot({ path: p }); return p; };
export const volt = (page: Page, ch: string, input: unknown = {}) =>
  page.evaluate(async ([c, i]) => { try { return { ok: true, v: await (window as any).volt[c as string](i) }; } catch (e: any) { return { ok: false, err: String(e?.message ?? e) }; } }, [ch, input] as const);
export const click = (page: Page, sel: string) => page.locator(sel).first().evaluate((e: HTMLElement) => e.click());
export const clickText = (page: Page, re: RegExp, sel = 'button') => page.locator(sel).filter({ hasText: re }).first().evaluate((e: HTMLElement) => e.click());
export async function setTheme(page: Page, t: 'light' | 'dark') {
  await page.evaluate((x) => localStorage.setItem('volt:theme', JSON.stringify({ state: { pref: x }, version: 0 })), t);
  await page.reload(); await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
  await sleep(800); await page.evaluate('window.__name = (f) => f'); await page.keyboard.press('Escape').catch(() => {});
}
export async function login(page: Page, email: string, pw: string) {
  const back = page.getByText('Back to sign in'); if (await back.count()) { await back.first().click(); await sleep(400); }
  const so = page.getByText('Sign in / Create account'); if (await so.count()) { await so.first().click(); await sleep(500); }
  await page.waitForSelector('input[type="email"], input[placeholder*="mail" i]', { timeout: 15000 });
  await page.locator('input[type="email"], input[placeholder*="mail" i]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(pw);
  await page.keyboard.press('Enter'); await sleep(2500);
}

// ── IPC log (main-process hook) ──
export const logLines = (w: Who): any[] => { try { return fs.readFileSync(`${SCRATCH}/ipc-${w}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
export const logMark = (w: Who) => logLines(w).length;
export const logSince = (w: Who, n: number, re = /^chain:/) => logLines(w).slice(n).filter((l) => re.test(l.ch));
export const seed = () => JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8')) as { col: string; ids: string[] };

// ── chain board helpers ──
export async function openChain(page: Page) {
  if (await page.locator('.react-flow__pane').count()) return;
  await click(page, 'button[title="Request chain board"]'); await sleep(900);
}
export async function closeChain(page: Page) {
  if (!(await page.locator('.react-flow__pane').count())) return;
  await click(page, 'button[title="Request chain board"]'); await sleep(400);
}
export const topbarSync = (page: Page) => page.evaluate(() => { const b = [...document.querySelectorAll('header button, button')].find((x) => /^(Synced|Syncing|Offline|Sync error|Conflict|\d+ pending)/.test((x as HTMLElement).innerText.trim())) as HTMLElement | undefined; return (b?.innerText ?? '').trim() + ' | ' + (b?.title ?? ''); });
export async function dropRequest(page: Page, requestId: string, dx = 0, dy = 0) {
  await page.evaluate(([id, dx, dy]) => {
    const pane = document.querySelector('.react-flow__pane')!.parentElement!.parentElement as HTMLElement; // wrapper w/ onDrop
    const target = document.querySelector('.react-flow__pane') as HTMLElement; const r = target.getBoundingClientRect();
    const dt = new DataTransfer(); dt.setData('text/plain', 'request:' + id);
    const x = r.x + r.width / 2 + (dx as number), y = r.y + r.height / 2 + (dy as number);
    const ev = (t: string) => new DragEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt });
    target.dispatchEvent(ev('dragenter')); target.dispatchEvent(ev('dragover')); target.dispatchEvent(ev('drop'));
  }, [requestId, dx, dy] as const);
  await sleep(300);
}
export async function pan(page: Page, dx: number, dy: number) {
  await page.evaluate(([dx, dy]) => {
    const t = document.querySelector('.react-flow__pane') as HTMLElement; const r = t.getBoundingClientRect(); const x = r.x + 200, y = r.y + 120;
    const f = (type: string, X: number, Y: number, tgt: EventTarget) => tgt.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true, cancelable: true, clientX: X, clientY: Y, button: 0, buttons: type.endsWith('up') ? 0 : 1, pointerId: 1, isPrimary: true, view: window }) : new MouseEvent(type, { bubbles: true, cancelable: true, clientX: X, clientY: Y, button: 0, buttons: type.endsWith('up') ? 0 : 1, view: window }));
    f('pointerdown', x, y, t); f('mousedown', x, y, t);
    for (let i = 1; i <= 10; i++) { f('pointermove', x + dx * i / 10, y + dy * i / 10, document); f('mousemove', x + dx * i / 10, y + dy * i / 10, document); }
    f('pointerup', x + dx, y + dy, document); f('mouseup', x + dx, y + dy, document);
  }, [dx, dy] as const);
  await sleep(200);
}
export async function zoomWheel(page: Page, delta = -300) {
  await page.evaluate((d) => { const t = document.querySelector('.react-flow__pane') as HTMLElement; const r = t.getBoundingClientRect(); t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: d, clientX: r.x + 300, clientY: r.y + 200 })); }, delta);
  await sleep(200);
}
/** Drag the first node by (dx,dy) over `ms` milliseconds (react-flow uses d3-drag: mouse events). */
export async function dragNode(page: Page, dx: number, dy: number, ms = 2000, idx = 0) {
  await page.evaluate(async ([dx, dy, ms, idx]) => {
    const n = document.querySelectorAll('.react-flow__node')[idx as number] as HTMLElement; const r = n.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + 12;
    const f = (type: string, X: number, Y: number, tgt: EventTarget) => tgt.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: X, clientY: Y, button: 0, buttons: type === 'mouseup' ? 0 : 1, view: window }));
    f('mousedown', x, y, n); const steps = 40;
    for (let i = 1; i <= steps; i++) { f('mousemove', x + (dx as number) * i / steps, y + (dy as number) * i / steps, document); await new Promise((r) => setTimeout(r, (ms as number) / steps)); }
    f('mouseup', x + (dx as number), y + (dy as number), document);
  }, [dx, dy, ms, idx] as const);
}
export const nodeCount = (page: Page) => page.locator('.react-flow__node').count();
export const boardNames = (w: Who, ws: string) => volt(connectCache.get(w)!, 'chain:list', { workspaceId: ws });
const connectCache = new Map<Who, Page>();
export async function switchWs(page: Page, name: string) {
  await click(page, 'header button:has(svg.lucide-chevron-down), button:has-text("· Team")'); await sleep(500);
  await page.getByText(name, { exact: false }).last().evaluate((e: HTMLElement) => e.click()); await sleep(1500);
}

// ── F4 helpers ──
export const evalp = <T = any>(page: Page, js: string) => page.evaluate(js) as Promise<T>;
export const lastEdited = (page: Page) => evalp(page, `(()=>{const b=[...document.querySelectorAll('button')].find(x=>/Last edited by/.test(x.innerText)); return b? [b.innerText.replace(/\\n/g,''),b.title]:null})()`);
export const clickLeaf = (page: Page, txt: string, nth = 0) => page.evaluate(([t, n]) => { const l = [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && x.textContent!.trim() === t); (l[n as number] as HTMLElement).click(); return l.length; }, [txt, nth] as const);
export const dialogText = (page: Page) => evalp<string>(page, `document.querySelector('[role=dialog]')?.innerText ?? ''`);
export const clickIn = (page: Page, sel: string, re: string) => page.evaluate(([s, r]) => { const b = [...document.querySelectorAll(s as string)].find((x) => new RegExp(r as string).test((x as HTMLElement).innerText || x.getAttribute('aria-label') || x.getAttribute('title') || '')) as HTMLElement | undefined; b?.click(); return !!b; }, [sel, re] as const);
export const openPanelFromLine = async (page: Page) => { await clickIn(page, 'button', 'Last edited by'); await sleep(1200); };
export const rows = (page: Page) => evalp<string[]>(page, `[...document.querySelectorAll('[role=dialog] li > button')].map(b=>b.innerText.replace(/\\n+/g,' | '))`);
export const closeAll = async (page: Page) => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape').catch(() => {}); await sleep(150); } };
export const PRESS = `(el)=>{const o={bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:'mouse',isPrimary:true}; el.dispatchEvent(new PointerEvent('pointerdown',o)); el.dispatchEvent(new MouseEvent('mousedown',o)); el.dispatchEvent(new PointerEvent('pointerup',o)); el.dispatchEvent(new MouseEvent('mouseup',o)); el.dispatchEvent(new MouseEvent('click',o));}`;
export async function switchWs2(page: Page, name: string) {
  await page.evaluate(`(${PRESS})([...document.querySelectorAll('header button, button')].find(b=>/· Team|Solo WS|Acme WS/.test(b.innerText)))`); await sleep(600);
  const ok = await page.evaluate(`(()=>{const m=[...document.querySelectorAll('[role=menuitem],[role=option]')].find(x=>x.innerText.trim().startsWith(${JSON.stringify(name)})); if(m){m.click(); return true} return document.body.innerText.slice(0,300)})()`); await sleep(1500); return ok;
}
export const flag = (w: Who, name: string, on: boolean) => { const f = `${SCRATCH}/flag-${w}.${name}`; if (on) fs.writeFileSync(f, '1'); else fs.rmSync(f, { force: true }); };
