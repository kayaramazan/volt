// F8 resource measurement: startup, idle footprint signed out / signed in, 60 s idle CPU, open/close cycles, lazy chunk check, send time.
import './f8-env';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, st, env, setSub, volt, openSettings, openTeams, closeAll, text } from './f8-lib';
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const mode = process.argv[2] ?? 'all';
(async () => { const s = st(), e = env(); const api = e.plain;
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 });
  const load = () => require('node:os').loadavg()[0].toFixed(1);
  if (mode === 'all' || mode === 'startup') {
    const out: number[] = [];
    for (let i = 0; i < 5; i++) { const dir = `${SCRATCH}/ud-ms${i}`; fs.rmSync(dir, { recursive: true, force: true }); const app = await launch({ userDataDir: dir, env: { VOLT_API_URL: api } }); out.push(Math.round(app.startupMs)); await app.close(); }
    console.log('startup signed-out fresh ms', JSON.stringify(out), 'median', median(out), 'load', load());
  }
  if (mode === 'all' || mode === 'so') {
    const app = await launch({ userDataDir: `${SCRATCH}/ud-so`, env: { VOLT_API_URL: api } }); await app.page.evaluate('window.__name=(f)=>f'); await sleep(20000);
    const r = []; for (let i = 0; i < 3; i++) { r.push(mem(app.pid).total); await sleep(5000); } console.log('idle mem signed-out total MB', JSON.stringify(r), 'load', load());
    console.log('resources loaded (signed out):', await app.page.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((n) => /Plan/.test(n!))));
    await app.close();
  }
  if (mode === 'all' || mode === 'si') {
    const dir = `${SCRATCH}/ud-si-${Date.now()}`; fs.rmSync(dir, { recursive: true, force: true });
    const app = await launch({ userDataDir: dir, env: { VOLT_API_URL: api } }); const p = app.page; await p.evaluate('window.__name=(f)=>f');
    await p.getByText('Sign in / Create account').first().click(); await sleep(500); await p.locator('input[type="email"]').first().fill(s.OWN.email); await p.locator('input[type="password"]').first().fill(s.pw); await p.keyboard.press('Enter'); await sleep(22000);
    console.log('resources loaded signed-in before opening Settings:', await p.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((n) => /Plan/.test(n!))));
    const r = []; for (let i = 0; i < 3; i++) { r.push(mem(app.pid)); await sleep(5000); } console.log('idle mem signed-in', JSON.stringify(r), 'load', load());
    const r0 = processTree(app.pid), t0 = Date.now(); await sleep(60000); const r1 = processTree(app.pid);
    console.log('idle CPU 60s % (signed in, active company, team ws)', round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2), 'load', load());
    // plan chunk lazy: signed in but a strip-free state
    await openSettings(p); await sleep(800); console.log('resources after Settings:', await p.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((n) => /Plan/.test(n!)))); await closeAll(p);
    // cycles
    const cyc = async (label: string, open: () => Promise<void>) => { const rows: any[] = [mem(app.pid)]; for (let i = 1; i <= 20; i++) { await open(); await sleep(250); await closeAll(p); await sleep(150); if (i === 10 || i === 20) rows.push(mem(app.pid)); } console.log(`cycles ${label} total MB at 0/10/20:`, rows.map((x) => x.total).join(' -> '), ' renderer:', rows.map((x) => x.renderer).join(' -> '), ' main:', rows.map((x) => x.main).join(' -> ')); };
    await cyc('Settings (Plan section)', async () => { await openSettings(p); });
    await cyc('Teams modal', async () => { await openTeams(p); });
    // send time: local server
    const srv = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end('{"ok":true}'); }).listen(9777, '127.0.0.1');
    const wl: any = (await volt(p, 'workspace:list')).v; const ws = wl.team[0] ?? wl.personal[0];
    const col: any = (await volt(p, 'collection:create', { workspaceId: ws.id, name: 'M', parentId: null })).v;
    const rq: any = (await volt(p, 'apiRequest:create', { workspaceId: ws.id, collectionId: col.id, name: 'echo', method: 'GET', url: 'http://127.0.0.1:9777/x' })).v;
    const ts: number[] = []; for (let i = 0; i < 12; i++) { const t = performance.now(); const r = await volt(p, 'request:send', { requestId: rq.id, workspaceId: ws.id }); ts.push(Math.round(performance.now() - t)); if (i === 0) console.log('send result ok?', r.ok, String(JSON.stringify(r)).slice(0, 120)); }
    console.log('send time ms (12):', JSON.stringify(ts), 'median', median(ts)); srv.close();
    await app.close();
  }
  process.exit(0); })();
