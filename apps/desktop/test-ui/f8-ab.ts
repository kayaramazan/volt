// A/B: this branch vs main dev build (git worktree in scratchpad), same session, alternating, load recorded per sample.
import './f8-env';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { launch, processTree } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, st, env, api } from './f8-lib';
const BASE = `${SCRATCH}/../base/apps/desktop`;
const fp = (pid: number) => { try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; } };
const mem = (root: number) => { const rows = processTree(root); const main = mainPidOf(root, rows); const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 }; for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, main)] += mb; m.total += mb; } for (const k in m) m[k] = round(m[k]); return m; };
const load = () => +os.loadavg()[0].toFixed(1);
const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const res: any = { so: { branch: [], main: [] }, cpu: { branch: [], main: [] }, mem: { branch: [], main: [] }, start: { branch: [], main: [] } };
const mode = process.argv[2] ?? 'all'; const N = +(process.argv[3] ?? 5);
(async () => { const e = env(); let s = st();
  if (!s.MEAS) { const email = `meas-${Date.now()}@example.com`; await api('POST', '/auth/register', undefined, { email, name: 'User MEAS', password: s.pw }); const l = await api('POST', '/auth/login', undefined, { email, password: s.pw }); s.MEAS = { email, id: l.body.user.id, token: l.body.sessionId }; fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify(s, null, 1)); for (let i = 0; i < 2; i++) await api('POST', '/workspaces', s.MEAS.token, { name: 'M' + i }); }
  const side = (n: string) => (n === 'main' ? { appDir: BASE } : {});
  if (mode === 'all' || mode === 'so') for (let i = 0; i < N; i++) for (const sd of (i % 2 ? ['main', 'branch'] : ['branch', 'main'])) {
    const app = await launch({ ...side(sd), userDataDir: `${SCRATCH}/ud-ab-${sd}-${Date.now()}`, env: { VOLT_API_URL: e.plain } }); await app.page.evaluate('window.__name=(f)=>f'); await sleep(20000);
    const m = mem(app.pid); res.start[sd].push(Math.round(app.startupMs)); res.so[sd].push(m.total); console.log(`so ${sd} start=${Math.round(app.startupMs)}ms mem=${m.total} (main ${m.main} r ${m.renderer} gpu ${m.gpu}) load=${load()}`); await app.close();
  }
  if (mode === 'all' || mode === 'si') for (let round_ = 0; round_ < 2; round_++) for (const sd of (round_ % 2 ? ['main', 'branch'] : ['branch', 'main'])) {
    const app = await launch({ ...side(sd), userDataDir: `${SCRATCH}/ud-abs-${sd}-${Date.now()}`, env: { VOLT_API_URL: e.plain } }); const p = app.page; await p.evaluate('window.__name=(f)=>f');
    await p.getByText('Sign in / Create account').first().click(); await sleep(500); await p.locator('input[type="email"]').first().fill(s.MEAS.email); await p.locator('input[type="password"]').first().fill(s.pw); await p.keyboard.press('Enter'); await sleep(25000);
    for (let w = 0; w < 5; w++) { const r0 = processTree(app.pid), t0 = Date.now(); await sleep(30000); const r1 = processTree(app.pid); const c = round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2); const m = mem(app.pid); res.cpu[sd].push(c); res.mem[sd].push(m.total); console.log(`si ${sd} r${round_} w${w} cpu=${c}% mem=${m.total} (main ${m.main} r ${m.renderer} gpu ${m.gpu}) load=${load()}`); }
    await app.close();
  }
  for (const k of ['start', 'so', 'cpu', 'mem']) console.log(k, 'branch median', med(res[k].branch), 'main median', med(res[k].main), 'n', res[k].branch.length, res[k].main.length, 'branch', JSON.stringify(res[k].branch), 'main', JSON.stringify(res[k].main));
  process.exit(0); })();
