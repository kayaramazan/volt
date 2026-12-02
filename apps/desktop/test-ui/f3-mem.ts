// Mid-phase F3 resource check: footprint after 20x chain panel open/close and 20x Globals modal, idle CPU + timers/IPC with chain panel open.
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { execFileSync } from 'node:child_process';
import { SCRATCH, sleep, shot } from './f3-lib';
import fs from 'node:fs';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (rootPid: number) => { const rows = processTree(rootPid); const main = mainPidOf(rootPid, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
(async () => {
  const log = `${SCRATCH}/ipc-M.log`; fs.rmSync(log, { force: true });
  const app = await launch({ userDataDir: `${SCRATCH}/ud-M`, port: 9465, env: { NODE_OPTIONS: `--require ${__dirname}/f3-ipc-hook.js`, F3_IPC_LOG: log } });
  const p = app.page; await p.evaluate('window.__name=(f)=>f'); console.log('startupMs', Math.round(app.startupMs)); console.log('load', execFileSync('uptime', { encoding: 'utf8' }).trim());
  const tog = () => p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click());
  const panel = () => p.locator('.react-flow__pane').count();
  if (await panel()) { await tog(); await sleep(500); }
  if (process.env.F3_WARM) { await tog(); await p.waitForSelector('.react-flow__pane'); await sleep(800); await tog(); await p.evaluate(() => (document.querySelector('button[title="Globals (set by scripts)"]') as HTMLElement).click()); await sleep(800); await p.keyboard.press('Escape'); }
  await sleep(15000); const base = mem(app.pid); console.log('baseline', JSON.stringify(base));
  const cycles = async (label: string, open: () => Promise<void>, close: () => Promise<void>) => { for (let i = 0; i < 20; i++) { await open(); await sleep(350); await close(); await sleep(250); } await sleep(5000); const m = mem(app.pid); console.log(label, JSON.stringify(m), `growth ${round(((m.total - base.total) / base.total) * 100, 1)}%`); return m; };
  const rend = () => p.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? 0);
  const h0 = await rend();
  await cycles('after 20x chain panel', async () => { await tog(); await p.waitForSelector('.react-flow__pane', { timeout: 5000 }); }, async () => { await tog(); });
  const afterChain = mem(app.pid);
  const gl = () => p.evaluate(() => (document.querySelector('button[title="Globals (set by scripts)"]') as HTMLElement).click());
  await cycles('after +20x Globals modal', async () => { await gl(); await p.waitForSelector('[role=dialog]', { timeout: 5000 }); }, async () => { await p.keyboard.press('Escape'); });
  console.log('renderer JS heap before/after (bytes)', h0, await rend());
  if (process.env.F3_WARM) { await cycles('2nd round 20x chain panel', async () => { await tog(); await p.waitForSelector('.react-flow__pane', { timeout: 5000 }); }, async () => { await tog(); }); await app.close(); process.exit(0); }
  // idle with chain panel open
  await tog(); await p.waitForSelector('.react-flow__pane'); await sleep(8000);
  await p.evaluate(() => { const w: any = window; w.__t = { si: 0, st: 0, raf: 0 }; const si = w.setInterval, st = w.setTimeout, raf = w.requestAnimationFrame; w.setInterval = (...a: any[]) => { w.__t.si++; return si(...a); }; w.setTimeout = (...a: any[]) => { w.__t.st++; return st(...a); }; w.requestAnimationFrame = (...a: any[]) => { w.__t.raf++; return raf(...a); }; });
  const mark = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
  const rows0 = processTree(app.pid), t0 = Date.now(); await sleep(60000); const rows1 = processTree(app.pid);
  console.log('load', execFileSync('uptime', { encoding: 'utf8' }).trim());
  console.log('idle 60s CPU % (all procs, cputime-delta):', round(cpuPercentFromDeltas(rows0, rows1, (Date.now() - t0) / 1000), 2));
  const ipc = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).slice(mark).map((l) => JSON.parse(l).ch); console.log('IPC calls in main during 60s idle:', ipc.length, JSON.stringify(ipc.reduce((a: any, c) => (a[c] = (a[c] ?? 0) + 1, a), {})));
  console.log('renderer setInterval/setTimeout/rAF scheduled in 60s idle:', JSON.stringify(await p.evaluate(() => (window as any).__t)));
  await shot(p, 'measure-idle-chain-open');
  await app.close(); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
