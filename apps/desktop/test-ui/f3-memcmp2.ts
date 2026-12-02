// 5,000-request workspace idle memory, baseline commit (worktree dev build) vs this tree, alternating. Seed with the same Postman import, restart, wait, footprint.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round, postmanCollection } from './measure';
import { SCRATCH, sleep } from './f3-lib';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
const N = +(process.argv[2] ?? 2);
(async () => { const out: Record<string, any[]> = { base: [], head: [] };
  for (let i = 0; i < N; i++) for (const w of ['base', 'head']) {
    const opts = w === 'base' ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}; const dir = `${SCRATCH}/ud-big-${w}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const file = `${dir}/p.json`; fs.writeFileSync(file, postmanCollection(5000));
    let app = await launch({ ...opts, userDataDir: dir });
    const r = await app.page.evaluate(async (f) => { const v = (window as any).volt; const ws = await v['workspace:list']({}); const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'P' })).id; return v['import:source']({ workspaceId: id, source: 'postman', filePath: f }); }, file);
    await app.close({ graceful: true }); await sleep(1500); fs.rmSync(file);
    app = await launch({ ...opts, userDataDir: dir }); await sleep(15000);
    const m = mem(app.pid); out[w].push({ startupMs: Math.round(app.startupMs), ...m }); console.log(w, i, 'import ok', r.success, JSON.stringify(out[w].at(-1)), 'load', require('node:os').loadavg()[0].toFixed(1)); await app.close(); }
  const avg = (a: any[], k: string) => round(a.reduce((s, x) => s + x[k], 0) / a.length, 1);
  for (const w of ['base', 'head']) console.log('AVG', w, JSON.stringify(Object.fromEntries(['startupMs', 'main', 'renderer', 'gpu', 'other', 'total'].map((k) => [k, avg(out[w], k)]))));
  process.exit(0); })();
