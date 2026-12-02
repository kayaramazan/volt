// 60 open/close cycles each of: chain panel, Globals modal, mocks dialogs (folder "Mocks…" + server settings); sampled every 20.
// Per-process footprint, renderer JS heap before/after forced GC, DOM counters (nodes, listeners). Profile ud-SI (signed in, Acme WS with boards and mocks).
import { execFileSync } from 'node:child_process';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import fs from 'node:fs';
import { SCRATCH, sleep, env, st, login } from './f3-lib';
import { openMocks } from './f3-mlib';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
(async () => { const e = env(), s = st(); const UD = `${SCRATCH}/ud-SI${process.env.F3_BASE ? 'b' : ''}`; fs.rmSync(UD, { recursive: true, force: true }); const app = await launch({ ...(process.env.F3_BASE ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}), userDataDir: UD, env: { VOLT_API_URL: e.plain } }); const p = app.page; await p.evaluate('window.__name=(f)=>f'); await sleep(2000); if (!(await p.getByText('Acme WS').count())) await login(p, s.A.email, s.pw); await sleep(20000);
  const cdp = await p.context().newCDPSession(p); await cdp.send('HeapProfiler.enable').catch(() => {});
  const sample = async (label: string) => { await sleep(4000); const before = await p.evaluate(() => (performance as any).memory.usedJSHeapSize); await cdp.send('HeapProfiler.collectGarbage'); await sleep(500); const after = await p.evaluate(() => (performance as any).memory.usedJSHeapSize); const d: any = await cdp.send('Memory.getDOMCounters'); const m = mem(app.pid);
    console.log(label.padEnd(22), JSON.stringify(m), `heap ${round(before / 1048576, 1)}->${round(after / 1048576, 1)}MB (post-GC)`, `nodes ${d.nodes} listeners ${d.jsEventListeners} docs ${d.documents}`, 'load', require('node:os').loadavg()[0].toFixed(1)); return m; };
  const tog = () => p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click());
  const panelOpen = () => p.locator('.react-flow__pane').count();
  const flows: Array<[string, () => Promise<void>]> = [
    ['chain panel', async () => { await tog(); await p.waitForSelector('.react-flow__pane', { timeout: 5000 }); await sleep(250); await tog(); await sleep(150); }],
    ['Globals modal', async () => { await p.evaluate(() => (document.querySelector('button[title^="Globals"]') as HTMLElement).click()); await p.waitForSelector('[role=dialog]', { timeout: 5000 }); await sleep(250); await p.keyboard.press('Escape'); await sleep(150); }],
    ['mocks dialogs', async () => { await openMocks(p); await sleep(250); await p.keyboard.press('Escape'); await sleep(200);
      await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement; b.click(); }); await p.waitForSelector('[role=dialog]', { timeout: 5000 }); await sleep(250); await p.keyboard.press('Escape'); await sleep(150); }],
    ['chain panel (again)', async () => { await tog(); await p.waitForSelector('.react-flow__pane', { timeout: 5000 }); await sleep(250); await tog(); await sleep(150); }],
  ];
  if (await panelOpen()) { await tog(); await sleep(400); }
  const base = await sample('start (cold)');
  for (const [name, fn] of flows) { console.log(`--- ${name}`); const s0 = await sample(`${name} 0`); for (let k = 1; k <= 3; k++) { for (let i = 0; i < 20; i++) await fn(); const m = await sample(`${name} ${k * 20}`); console.log(`   total vs start ${round(((m.total - base.total) / base.total) * 100, 1)}%  vs phase-start ${round(((m.total - s0.total) / s0.total) * 100, 1)}%`); } }
  await app.close(); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
