// Idle memory + startup, signed out, same machine state: baseline commit 7832f04 (dev build in a git worktree) vs this tree (dev build), alternating, N repeats.
import { execFileSync } from 'node:child_process';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { SCRATCH, sleep } from './f3-lib';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
const N = +(process.argv[2] ?? 3);
(async () => { const out: Record<string, any[]> = { base: [], head: [] };
  for (let i = 0; i < N; i++) for (const w of ['base', 'head']) {
    const app = await launch(w === 'base' ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}); await sleep(15000);
    const m = mem(app.pid); out[w].push({ startupMs: Math.round(app.startupMs), ...m }); console.log(w, i, JSON.stringify(out[w].at(-1)), 'load', require('node:os').loadavg()[0].toFixed(1)); await app.close(); }
  const avg = (a: any[], k: string) => round(a.reduce((s, x) => s + x[k], 0) / a.length, 1);
  for (const w of ['base', 'head']) console.log('AVG', w, JSON.stringify(Object.fromEntries(['startupMs', 'main', 'renderer', 'gpu', 'other', 'total'].map((k) => [k, avg(out[w], k)]))));
  process.exit(0); })();
