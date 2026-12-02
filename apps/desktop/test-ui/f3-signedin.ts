// signed-in idle footprint (this tree): fresh profile, user A on the F3b backend, team workspaces synced, 20 s settle, 3 samples; then 60 s idle CPU (cputime delta) with load.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, st, env, login } from './f3-lib';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
(async () => { const s = st(), e = env(); const dir = `${SCRATCH}/ud-SI`; fs.rmSync(dir, { recursive: true, force: true });
  const app = await launch({ ...(process.env.F3_BASE ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}), userDataDir: dir, env: { VOLT_API_URL: e.plain } }); await app.page.evaluate('window.__name=(f)=>f'); console.log('startup (signed out first window) ms', Math.round(app.startupMs));
  await login(app.page, s.A.email, s.pw); await sleep(20000);
  for (let i = 0; i < 3; i++) { console.log('signed-in', JSON.stringify(mem(app.pid)), 'load', require('node:os').loadavg()[0].toFixed(1)); await sleep(5000); }
  const r0 = processTree(app.pid), t0 = Date.now(); await sleep(60000); const r1 = processTree(app.pid);
  console.log('signed-in idle CPU 60s %', round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2), 'load', require('node:os').loadavg()[0].toFixed(1)); await app.close(); process.exit(0); })();
