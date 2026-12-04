// F4 A/B: main worktree dev build vs this tree. modes: prep | small [N] | big [N] | cycles
import './f4-env';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, st, env, evalp } from './f4-lib';
const BASE = `${SCRATCH}/base/apps/desktop`; const meas = () => JSON.parse(fs.readFileSync(`${SCRATCH}/meas.json`, 'utf8'));
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
const load = () => +os.loadavg()[0].toFixed(1); const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const side = (n: string) => (n === 'base' ? { appDir: BASE } : {});
const mode = process.argv[2]; const N = +(process.argv[3] ?? 5); const log = (s: string) => { console.log(s); fs.appendFileSync(`${SCRATCH}/ab.log`, s + '\n'); };
async function signIn(app: any, email: string) { const p = app.page; await p.evaluate('window.__name=(f)=>f'); await p.getByText('Sign in / Create account').first().click(); await sleep(500); await p.locator('input[type="email"]').first().fill(email); await p.locator('input[type="password"]').first().fill(st().pw); await p.keyboard.press('Enter'); }
const localCount = (dir: string) => { try { return +execFileSync('sqlite3', ['-readonly', `${dir}/volt.db`, 'select count(*) from api_requests'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return -1; } };
(async () => { const e = env(); const M = meas();
  if (mode === 'prep') for (const sd of ['base', 'head']) { const dir = `${SCRATCH}/ud-ab-${sd}`; fs.rmSync(dir, { recursive: true, force: true }); const app = await launch({ ...side(sd), userDataDir: dir, env: { VOLT_API_URL: e.plain } }); await signIn(app, M.MEAS.email); await sleep(25000); log(`prep ${sd} local requests ${localCount(dir)}`); await app.close({ graceful: true }); }
  if (mode === 'small') { const r: any = { start: { base: [], head: [] }, mem: { base: [], head: [] }, cpu: { base: [], head: [] } };
    for (let i = 0; i < N; i++) for (const sd of (i % 2 ? ['head', 'base'] : ['base', 'head'])) {
      const app = await launch({ ...side(sd), userDataDir: `${SCRATCH}/ud-ab-${sd}`, env: { VOLT_API_URL: e.plain } }); r.start[sd].push(Math.round(app.startupMs)); await sleep(25000);
      const r0 = processTree(app.pid), t0 = Date.now(); await sleep(60000); const r1 = processTree(app.pid); const c = round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2); const m = mem(app.pid);
      r.cpu[sd].push(c); r.mem[sd].push(m.total); log(`small ${sd} i=${i} start=${Math.round(app.startupMs)}ms mem=${m.total} (main ${m.main} r ${m.renderer} gpu ${m.gpu} other ${m.other}) cpu60=${c}% load=${load()}`); await app.close(); await sleep(1500); }
    for (const k of ['start', 'mem', 'cpu']) log(`SMALL ${k} base median ${med(r[k].base)} head median ${med(r[k].head)} base ${JSON.stringify(r[k].base)} head ${JSON.stringify(r[k].head)}`); }
  if (mode === 'big') { const r: any = { pull: { base: [], head: [] }, mem: { base: [], head: [] }, rend: { base: [], head: [] }, main: { base: [], head: [] } };
    for (let i = 0; i < N; i++) for (const sd of (i % 2 ? ['head', 'base'] : ['base', 'head'])) {
      const dir = `${SCRATCH}/ud-big-${sd}`; fs.rmSync(dir, { recursive: true, force: true });
      const app = await launch({ ...side(sd), userDataDir: dir, env: { VOLT_API_URL: e.plain } }); await signIn(app, M.BIGU.email); const t0 = Date.now(); let ms = -1;
      for (let k = 0; k < 400; k++) { await sleep(250); if (localCount(dir) >= 5000) { ms = Date.now() - t0; break; } }
      await sleep(15000); const m = mem(app.pid); r.pull[sd].push(ms); r.mem[sd].push(m.total); r.rend[sd].push(m.renderer); r.main[sd].push(m.main);
      log(`big ${sd} i=${i} login->5000 rows ${ms}ms (incl. login) mem=${m.total} (main ${m.main} r ${m.renderer} gpu ${m.gpu}) load=${load()}`); await app.close(); await sleep(1500); }
    for (const k of ['pull', 'mem', 'rend', 'main']) log(`BIG ${k} base median ${med(r[k].base)} head median ${med(r[k].head)} base ${JSON.stringify(r[k].base)} head ${JSON.stringify(r[k].head)}`); }
  if (mode === 'cycles') { const app = await launch({ userDataDir: `${SCRATCH}/ud-ab-head`, env: { VOLT_API_URL: e.plain } }); const p = app.page; await p.evaluate('window.__name=(f)=>f'); await sleep(20000);
    await p.evaluate(() => [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && /^Payments/.test(x.textContent!.trim())).forEach((x) => (x as HTMLElement).click())); await sleep(800);
    await p.evaluate(() => [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && /invoice$/.test(x.textContent!.trim())).forEach((x) => (x as HTMLElement).click())); await sleep(1000);
    log(`line present: ${await evalp(p, "!![...document.querySelectorAll('button')].find(x=>/Last edited by/.test(x.innerText))")}`);
    const chunk = () => evalp(p, `performance.getEntriesByType('resource').map(x=>x.name.split('/').pop()).filter(n=>/History/.test(n))`);
    log(`chunk before open: ${JSON.stringify(await chunk())}`); const rows: any[] = [mem(app.pid)]; const heap = async () => evalp<number>(p, `(performance.memory?.usedJSHeapSize||0)/1048576`);
    const h: number[] = [await heap()];
    for (let i = 1; i <= 20; i++) { await p.evaluate(`[...document.querySelectorAll('button')].find(x=>/Last edited by/.test(x.innerText))?.click()`); await sleep(900); await p.keyboard.press('Escape'); await sleep(400); if (i === 1) log(`chunk after first open: ${JSON.stringify(await chunk())}`); if (i === 10 || i === 20) { await sleep(1500); rows.push(mem(app.pid)); h.push(await heap()); } }
    log(`cycles total ${rows.map((x) => x.total).join(' -> ')} renderer ${rows.map((x) => x.renderer).join(' -> ')} main ${rows.map((x) => x.main).join(' -> ')} jsheapMB ${h.map((x) => x.toFixed(1)).join(' -> ')} load=${load()}`);
    await app.close(); }
  process.exit(0); })();
