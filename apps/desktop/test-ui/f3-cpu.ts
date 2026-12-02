// Idle CPU (60 s, cputime delta, all processes) signed in: control, chain panel open, mock server running. Counts main IPC calls and renderer timers/rAF per window.
import fs from 'node:fs';
import { launch, processTree } from './launcher';
import { round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, env, volt, shot } from './f3-lib';
(async () => { const e = env(); const log = `${SCRATCH}/ipc-CPU.log`; fs.rmSync(log, { force: true });
  const app = await launch({ ...(process.env.F3_BASE ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}), userDataDir: `${SCRATCH}/ud-SI${process.env.F3_BASE ? 'b' : ''}`, env: { VOLT_API_URL: e.plain, NODE_OPTIONS: `--require ${__dirname}/f3-ipc-hook.js`, F3_IPC_LOG: log } }); const p = app.page; await p.evaluate('window.__name=(f)=>f'); await sleep(15000);
  await p.evaluate(() => { const w: any = window; w.__t = { si: 0, st: 0, raf: 0 }; const si = w.setInterval, st = w.setTimeout, raf = w.requestAnimationFrame; w.setInterval = (...a: any[]) => { w.__t.si++; return si(...a); }; w.setTimeout = (...a: any[]) => { w.__t.st++; return st(...a); }; w.requestAnimationFrame = (...a: any[]) => { w.__t.raf++; return raf(...a); }; });
  const win = async (label: string) => { await p.evaluate(() => { (window as any).__t = { si: 0, st: 0, raf: 0 }; }); const mark = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
    const r0 = processTree(app.pid), t0 = Date.now(); const l0 = require('node:os').loadavg()[0]; await sleep(60000); const r1 = processTree(app.pid);
    const ipc = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).slice(mark).map((l) => JSON.parse(l).ch); const cnt = ipc.reduce((a: any, c: string) => (a[c] = (a[c] ?? 0) + 1, a), {});
    console.log(label.padEnd(18), 'CPU %', round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2), '| load1 start/end', l0.toFixed(1), require('node:os').loadavg()[0].toFixed(1), '| IPC calls', ipc.length, JSON.stringify(cnt), '| renderer timers/rAF', JSON.stringify(await p.evaluate(() => (window as any).__t))); };
  if (await p.locator('.react-flow__pane').count()) { await p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click()); await sleep(500); }
  await win('control (panel off)'); if (process.env.F3_BASE) { await app.close(); process.exit(0); }
  await p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click()); await p.waitForSelector('.react-flow__pane'); await sleep(3000); await shot(p, 'cpu-chain-open'); await win('chain panel open');
  await p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click()); await sleep(1000);
  console.log('mock start', JSON.stringify((await volt(p, 'mock:start', { port: 3798 })).v)); await sleep(3000); await win('mock server on');
  await volt(p, 'mock:stop', {}); await app.close(); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
