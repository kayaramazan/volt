// F8 UI test helpers (phase 8a desktop). Re-uses f3-lib/f2-lib; F2_SCRATCH points at the f8 scratch dir.
import './f8-env';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { launch } from './launcher';
import { SCRATCH, sleep, st, env, text, api, shot as _shot, setTheme, clickText, login } from './f2-lib';
export { SCRATCH, sleep, st, env, text, api, setTheme, clickText, login };
export const PORT = 9533;
export const PROXY = 9583;
export const WEB = 'http://localhost:3000';
export const shot = async (page: Page, name: string) => { const d = path.join(SCRATCH, 'shots'); fs.mkdirSync(d, { recursive: true }); const p = path.join(d, name + '.png'); await page.screenshot({ path: p }); return p; };
export const pgContainer = () => {
  const port = new URL(env().pg).port;
  return execFileSync('docker', ['ps', '--format', '{{.Names}} {{.Ports}}'], { encoding: 'utf8' }).split('\n').find((l) => l.includes(`:${port}->`))!.split(' ')[0]!;
};
export function sql(q: string): string {
  return execFileSync('docker', ['exec', pgContainer(), 'psql', '-U', 'volt', '-d', 'volt_test', '-At', '-F', '|', '-c', q], { encoding: 'utf8' }).trim();
}
export const setOffline = (off: boolean) => { const f = `${SCRATCH}/off-F8`; if (off) fs.writeFileSync(f, '1'); else fs.rmSync(f, { force: true }); };
export function stopApp() { for (let i = 0; i < 20; i++) { try { execFileSync('pkill', ['-f', `remote-debugging-port=${PORT}`]); } catch { break; } execFileSync('sleep', ['0.5']); } try { execFileSync('pkill', ['-9', '-f', `remote-debugging-port=${PORT}`]); } catch {} execFileSync('sleep', ['1']); }
export const ud = (n = 'F8') => `${SCRATCH}/ud-${n}`;
export const OPENLOG = `${SCRATCH}/open.log`;
export const opens = (): string[] => { try { return fs.readFileSync(OPENLOG, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
export async function startApp(opts: { fresh?: boolean; name?: string; extraEnv?: Record<string, string> } = {}) {
  const dir = ud(opts.name);
  if (opts.fresh) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const app = await launch({ userDataDir: dir, port: PORT, env: { VOLT_API_URL: `http://127.0.0.1:${PROXY}`, VOLT_WEB_URL: WEB, NODE_OPTIONS: `--require ${__dirname}/f8-hook.js`, F8_OPEN_LOG: OPENLOG, ...opts.extraEnv } });
  await app.page.evaluate('window.__name=(f)=>f'); await sleep(1500);
  return app;
}
export async function connect() {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('file:') || p.url().startsWith('http'))!;
  await page.evaluate('window.__name=(f)=>f');
  return { browser, page };
}
export const click = (page: Page, sel: string) => page.locator(sel).first().evaluate((e: HTMLElement) => e.click());
export const openSettings = async (page: Page) => { await page.keyboard.press('Escape').catch(() => {}); await sleep(200); await page.locator('button[title="Settings"]').first().evaluate((e: HTMLElement) => e.click()); await sleep(700); };
export const openTeams = async (page: Page) => { await openSettings(page); await page.getByText('Manage teams').first().evaluate((e: HTMLElement) => e.click()); await sleep(800); };
export const closeAll = async (page: Page) => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape').catch(() => {}); await sleep(150); } };
export const volt = (page: Page, ch: string, input: unknown = {}) =>
  page.evaluate(async ([c, i]) => { try { return { ok: true, v: await (window as any).volt[c as string](i) }; } catch (e: any) { return { ok: false, err: String(e?.message ?? e) }; } }, [ch, input] as const);
/** Sign out of the current profile through settings is flaky; just wipe the profile with startApp({fresh:true}) then login. */
export async function loginAs(page: Page, who: string) {
  const s = st();
  const back = page.getByText('Back to sign in'); if (await back.count()) { await back.first().click(); await sleep(400); }
  const so = page.getByText('Sign in / Create account'); if (await so.count()) { await so.first().click(); await sleep(500); }
  await login(page, s[who].email, s.pw); await sleep(3000);
}
// ── plan state setters (SQL, personal = user subscription, company = org subscription) ──
const iso = (d: number) => `now() + interval '${d} days'`;
export function setSub(target: { user?: string; org?: string }, v: { plan: string; status: string; trialDays?: number | null; graceDays?: number | null; cancelDays?: number | null; seats?: number; paid?: boolean }) {
  const col = target.user ? 'user_id' : 'organization_id'; const id = target.user ?? target.org;
  const trial = v.trialDays == null ? 'NULL' : iso(v.trialDays); const grace = v.graceDays == null ? 'NULL' : iso(v.graceDays);
  const cpe = v.paid ? `now() - interval '16 days'` : v.cancelDays == null ? 'NULL' : iso(v.cancelDays);
  sql(`INSERT INTO subscriptions (id, ${col}, plan, status, trial_ends_at, grace_until, current_period_end, cancel_at_period_end, seats, billing_customer_id, ever_paid_at, updated_at) VALUES (gen_random_uuid(), '${id}', '${v.plan}', '${v.status}', ${trial}, ${grace}, ${cpe}, ${v.cancelDays != null}, ${v.seats ?? 1}, ${v.paid ? "'cus_fake'" : 'NULL'}, ${v.paid ? "now() - interval '30 days'" : 'NULL'}, now()) ON CONFLICT (${col}) DO UPDATE SET plan=EXCLUDED.plan, status=EXCLUDED.status, trial_ends_at=EXCLUDED.trial_ends_at, grace_until=EXCLUDED.grace_until, current_period_end=EXCLUDED.current_period_end, cancel_at_period_end=EXCLUDED.cancel_at_period_end, seats=EXCLUDED.seats, billing_customer_id=EXCLUDED.billing_customer_id, ever_paid_at=EXCLUDED.ever_paid_at, updated_at=now()`);
}
export const account = async (who: string) => (await api('GET', '/workspaces', st()[who].token)).body;
export const pushAccountRefresh = async () => { /* the server pushes the SSE account event itself on plan changes through billing; direct SQL does not. Use refresh() */ };
/** Fresh profile signed in as `who` (stops any running app first). Returns the page. */
export async function asUser(who: string, theme: 'light' | 'dark' = 'light') {
  stopApp(); await sleep(1500);
  const app = await startApp({ fresh: true, name: 'F8-' + Date.now() }); const p = app.page;
  await loginAs(p, who); await sleep(2500);
  if (theme === 'dark') await setTheme(p, 'dark'); else await setTheme(p, 'light');
  return { app, page: p };
}
export const settingsPlanText = async (page: Page) => { await openSettings(page); const t = await text(page); return t.slice(t.indexOf('Settings'), t.indexOf('WORKSPACE')); };
