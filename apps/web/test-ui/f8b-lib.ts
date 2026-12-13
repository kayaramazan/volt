import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
export const SCRATCH = process.env.F8B_SCRATCH ?? path.join(os.tmpdir(), 'volt-f8b');
export const env = () => JSON.parse(fs.readFileSync(path.join(SCRATCH, 'f8b-env.json'), 'utf8'));
export const st = () => JSON.parse(fs.readFileSync(path.join(SCRATCH, 'state.json'), 'utf8'));
export const saveSt = (s: unknown) => fs.writeFileSync(path.join(SCRATCH, 'state.json'), JSON.stringify(s, null, 1));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const ORIGINS = { dev: 'http://localhost:3101', exp: 'http://localhost:3200' } as const;
export const PW = 'password123';
export const pgContainer = () => {
  const port = new URL(env().pg).port;
  return execFileSync('docker', ['ps', '--format', '{{.Names}} {{.Ports}}'], { encoding: 'utf8' }).split('\n').find((l) => l.includes(`:${port}->`))!.split(' ')[0]!;
};
export function sql(q: string): string {
  return execFileSync('docker', ['exec', pgContainer(), 'psql', '-U', 'volt', '-d', 'volt_test', '-At', '-F', '|', '-c', q], { encoding: 'utf8' }).trim();
}
export async function api(method: string, p: string, token?: string, body?: unknown, base?: string) {
  const r = await fetch(`${base ?? env().api}${p}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
export async function loginTok(email: string) { const r = await api('POST', '/auth/login', undefined, { email, password: PW }); if (r.status !== 200) throw new Error('login ' + email + ' ' + JSON.stringify(r)); return r.body.sessionId as string; }
export const DAY = 86_400_000;
const iso = (d: number) => `now() + interval '${d} days'`;
export function setSub(target: { user?: string; org?: string }, v: { plan: string; status: string; trialDays?: number | null; graceDays?: number | null; cancelDays?: number | null; seats?: number; paid?: boolean; interval?: 'MONTH' | 'YEAR' | null; sub?: boolean }) {
  const col = target.user ? 'user_id' : 'organization_id'; const id = target.user ?? target.org;
  const trial = v.trialDays == null ? 'NULL' : iso(v.trialDays); const grace = v.graceDays == null ? 'NULL' : iso(v.graceDays);
  const cpe = v.paid ? (v.cancelDays != null ? iso(v.cancelDays) : iso(20)) : 'NULL';
  const interval = v.interval ? `'${v.interval}'` : 'NULL';
  const sub = v.paid ? `'sub_fake_${id!.slice(0, 8)}'` : 'NULL';
  sql(`INSERT INTO subscriptions (id, ${col}, plan, status, trial_ends_at, trial_used_at, grace_until, current_period_end, cancel_at_period_end, seats, interval, billing_customer_id, billing_subscription_id, ever_paid_at, updated_at) VALUES (gen_random_uuid(), '${id}', '${v.plan}', '${v.status}', ${trial}, ${v.trialDays != null || v.graceDays != null ? 'now()' : 'NULL'}, ${grace}, ${cpe}, ${v.cancelDays != null}, ${v.seats ?? 1}, ${interval}, ${v.paid ? "'cus_fake'" : 'NULL'}, ${sub}, ${v.paid ? "now() - interval '30 days'" : 'NULL'}, now()) ON CONFLICT (${col}) DO UPDATE SET plan=EXCLUDED.plan, status=EXCLUDED.status, trial_ends_at=EXCLUDED.trial_ends_at, trial_used_at=EXCLUDED.trial_used_at, grace_until=EXCLUDED.grace_until, current_period_end=EXCLUDED.current_period_end, cancel_at_period_end=EXCLUDED.cancel_at_period_end, seats=EXCLUDED.seats, interval=EXCLUDED.interval, billing_customer_id=EXCLUDED.billing_customer_id, billing_subscription_id=EXCLUDED.billing_subscription_id, ever_paid_at=EXCLUDED.ever_paid_at, updated_at=now()`);
}
export type Mode = 'dev' | 'exp';
export type Vp = 'desk' | 'phone';
export const VP = { desk: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } } as const;
let browser: Browser | null = null;
export async function launch() { if (!browser) browser = await chromium.launch({ channel: 'chrome', headless: true }); return browser; }
export async function closeBrowser() { await browser?.close(); browser = null; }
export interface Net { reqs: { url: string; method: string; type: string; status?: number }[]; external: string[]; msgs: string[] }
/** New isolated context; logs requests, console errors, blocks anything not localhost (records it). */
export async function ctxFor(vp: Vp = 'desk', opts: { scheme?: 'dark' | 'light' } = {}): Promise<{ ctx: BrowserContext; net: Net }> {
  const b = await launch();
  const ctx = await b.newContext({ viewport: VP[vp], colorScheme: opts.scheme ?? 'dark', deviceScaleFactor: 1 });
  const xff = '10.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250);
  const net: Net = { reqs: [], external: [], msgs: [] };
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname)) { net.external.push(route.request().method() + ' ' + route.request().url()); return route.abort(); }
    return route.continue(u.port === '4000' || u.port === '4001' ? { headers: { ...route.request().headers(), 'x-forwarded-for': xff } } : undefined);
  });
  ctx.on('request', (r) => net.reqs.push({ url: r.url(), method: r.method(), type: r.resourceType() }));
  ctx.on('response', (r) => { const e = net.reqs.find((x) => x.url === r.url() && x.status == null); if (e) e.status = r.status(); });
  ctx.on('page', (p) => { p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) net.msgs.push(m.type() + ': ' + m.text()); }); p.on('pageerror', (e) => net.msgs.push('pageerror: ' + e.message)); });
  return { ctx, net };
}
export const shot = async (page: Page, name: string, full = true) => { const d = path.join(SCRATCH, 'shots'); fs.mkdirSync(d, { recursive: true }); const p = path.join(d, name + '.png'); await page.screenshot({ path: p, fullPage: full }); return p; };
export async function signIn(page: Page, mode: Mode, email: string, next?: string) {
  await page.goto(ORIGINS[mode] + '/signin/' + (next ? `?next=${encodeURIComponent(next)}` : ''));
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/^password/i).fill(PW);
  await page.getByRole('button', { name: /^sign in$/i }).click();
}
/** Cookie-based sign in without UI (POST /auth/login from the page origin so Set-Cookie sticks). */
export async function cookieLogin(ctx: BrowserContext, email: string) {
  const r = await ctx.request.post(env().api.replace('127.0.0.1', 'localhost') + '/auth/login', { data: { email, password: PW, client: 'web' }, headers: { origin: ORIGINS.exp, 'x-forwarded-for': '10.8.1.' + Math.floor(Math.random() * 250) } });
  return r.status();
}
export const bodyText = (page: Page) => page.evaluate(() => document.body.innerText);
export const results: { id: string; ok: boolean; note: string }[] = [];
export const rec = (id: string, ok: boolean, note = '') => { results.push({ id, ok, note }); console.log(ok ? 'PASS' : 'FAIL', id, note); };
/** Opens a dialog via `open()`, checks initial focus on Cancel, Tab trap, Escape closes and focus returns to the opener. */
export async function dialogCheck(page: Page, id: string, open: () => Promise<void>, openerSel: string, expectCancel = 'Cancel') {
  await open(); await sleep(300);
  const info = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); const a = document.activeElement as HTMLElement | null; return { has: !!d, active: a?.textContent?.trim() ?? '', inside: !!d && !!a && d.contains(a), labelled: d?.getAttribute('aria-labelledby') ?? null, modal: d?.matches(':modal') ?? false }; });
  const trapped: boolean[] = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); trapped.push(await page.evaluate(() => { const d = document.querySelector('dialog[open]'); const a = document.activeElement; return !!d && (d.contains(a) || a === document.body || a === document.documentElement); })); }
  await page.keyboard.press('Escape'); await sleep(300);
  const after = await page.evaluate((s) => ({ open: !!document.querySelector('dialog[open]'), onOpener: s.startsWith('text:') ? (document.activeElement as HTMLElement | null)?.textContent?.trim() === s.slice(5) : ((document.activeElement as HTMLElement | null)?.matches(s) ?? false), active: (document.activeElement as HTMLElement | null)?.outerHTML.slice(0, 80) }), openerSel);
  rec(`${id}:dialog-a11y`, info.has && info.modal && info.inside && info.active === expectCancel && trapped.every(Boolean) && !after.open && after.onOpener, JSON.stringify({ info, trapped: trapped.join(), after }));
}
/** Register a remote subscription in the fake Polar state (id must match subscriptions.billing_subscription_id). */
export function fakeRemoteSub(id: string, o: { acct: ['user' | 'org', string]; seats?: number; status?: string; product?: string; customer?: string }) {
  const f = env().stateFile; const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  s.subs[id] = { id, status: o.status ?? 'active', customer_id: o.customer ?? 'cus_fake', product_id: o.product ?? 'prod_bm', seats: o.acct[0] === 'org' ? o.seats ?? 5 : null,
    metadata: { accountKind: o.acct[0], accountId: o.acct[1] }, cancel_at_period_end: false, trial_end: null, pending_update: null,
    current_period_end: new Date(Date.now() + 20 * DAY).toISOString() };
  fs.writeFileSync(f, JSON.stringify(s, null, 1));
}
export const fakeState = () => JSON.parse(fs.readFileSync(env().stateFile, 'utf8'));
