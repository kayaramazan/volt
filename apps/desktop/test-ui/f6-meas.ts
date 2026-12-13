// F6 A/B resource measurement. tsx test-ui/f6-meas.ts <wtRoot> <outJson> [scenarios=logged-out,signed-in,large] [n=3] [idle=60]
// wtRoot contains A/ and B/ git worktrees (both built). Interleaves A and B, fresh data dir per run.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cpuPercentFromDeltas } from './cpu';
import { startBackend } from '../../backend/scripts/dev-backend';
import { launch, dismissDialogs, processTree, loginViaApp, type LaunchedApp } from './launcher';
import { mainPidOf, roleOf, parseFootprintMB, round, postmanCollection } from './measure';

const [wt, out, scen = 'logged-out,signed-in,large', nStr = '3', idleStr = '60'] = process.argv.slice(2);
const N = +nStr, IDLE = +idleStr;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: any = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
const save = () => fs.writeFileSync(out, JSON.stringify(results, null, 1));
const PW = 'Passw0rd!-ui-test';

function fp(pid: number): number {
  try { return parseFootprintMB(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0; } catch { return 0; }
}
function mem(app: LaunchedApp) {
  const rows = processTree(app.pid); const mp = mainPidOf(app.pid, rows);
  const m: any = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 };
  for (const p of rows) { const mb = fp(p.pid); m[roleOf(p, mp)] += mb; m.total += mb; }
  for (const k of Object.keys(m)) m[k] = round(m[k]);
  return m;
}
function load() {
  const o = execFileSync('sh', ['-c', "uptime | sed 's/.*load averages: //'; ps -A -o %cpu=,comm= | sort -rn | head -3 | cut -c1-80"], { encoding: 'utf8' });
  return o.trim().replace(/\n/g, ' | ');
}
async function measure(app: LaunchedApp) {
  await dismissDialogs(app.page);
  await sleep(12000);
  const start = processTree(app.pid); const t0 = Date.now(); const samples: number[] = [];
  do { samples.push(processTree(app.pid).reduce((s, p) => s + p.cpu, 0)); await sleep(2000); } while (Date.now() < t0 + IDLE * 1000);
  const end = processTree(app.pid);
  const avg = cpuPercentFromDeltas(start, end, (Date.now() - t0) / 1000);
  return { startupMs: Math.round(app.startupMs), memMB: mem(app), cpu: { avg: round(avg, 2), max: round(Math.max(...samples), 2) } };
}
const appDirOf = (s: string) => path.join(wt, s, 'apps/desktop');

async function seedLarge(s: string, dest: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f6seed-'));
  const file = path.join(dir, 'c.json'); fs.writeFileSync(file, postmanCollection(5000));
  const app = await launch({ appDir: appDirOf(s), userDataDir: dir });
  try {
    const r = await app.page.evaluate(async (fp2) => { const v = (window as any).volt; const ws = await v['workspace:list']({}); const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'P' })).id; return v['import:source']({ workspaceId: id, source: 'postman', filePath: fp2 }); }, file);
    if (!r.success) throw new Error('seed ' + r.errorMessage);
  } finally { await app.close({ graceful: true }); }
  fs.rmSync(file, { force: true });
  fs.cpSync(dir, dest, { recursive: true }); fs.rmSync(dir, { recursive: true, force: true });
}

async function rest(api: string, m: string, p: string, tok?: string, body?: unknown) {
  const r = await fetch(api + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}

(async () => {
  const sides = ['A', 'B'];
  if (scen.includes('logged-out')) {
    for (let i = 0; i < N; i++) for (const s of sides) {
      const l = load(); const app = await launch({ appDir: appDirOf(s) });
      try { const r = await measure(app); (results['logged-out'] ??= { A: [], B: [] })[s].push({ ...r, load: l }); save(); console.log('logged-out', s, i, JSON.stringify(r)); } finally { await app.close({ graceful: true }); }
    }
  }
  if (scen.includes('signed-in')) {
    const be = await startBackend({ quiet: true });
    try {
      const api = be.apiUrl; const email = `m-${Date.now()}@volt.test`;
      await rest(api, 'POST', '/api/auth/register', undefined, { email, name: 'Meas', password: PW });
      const tok = (await rest(api, 'POST', '/api/auth/login', undefined, { email, password: PW })).sessionId;
      const team = await rest(api, 'POST', '/api/teams', tok, { name: 'Meas Team' });
      const orgId = team.organizationId ?? execFileSync('docker', ['exec', be.pg.name, 'psql', '-U', 'volt', '-d', 'volt_test', '-At', '-c', `select organization_id from teams where id='${team.id}'`], { encoding: 'utf8' }).trim();
      execFileSync('docker', ['exec', be.pg.name, 'psql', '-U', 'volt', '-d', 'volt_test', '-c', `INSERT INTO subscriptions (id, organization_id, plan, status, seats, billing_customer_id, ever_paid_at, current_period_end, updated_at) VALUES (gen_random_uuid(), '${orgId}', 'BUSINESS', 'ACTIVE', 5, 'cus_fake', now() - interval '30 days', now() + interval '16 days', now()) ON CONFLICT (organization_id) DO UPDATE SET plan='BUSINESS', status='ACTIVE', seats=5`], { stdio: 'ignore' });
      // seed team workspace with 300 requests via B client
      const sd = fs.mkdtempSync(path.join(os.tmpdir(), 'f6team-')); const file = path.join(sd, 'c.json'); fs.writeFileSync(file, postmanCollection(300));
      const a = await launch({ appDir: appDirOf('B'), userDataDir: sd, env: { VOLT_API_URL: api } });
      try {
        if (!(await loginViaApp(a.page, { apiUrl: api, email, password: PW, name: 'Meas' }))) throw new Error('login failed');
        await dismissDialogs(a.page);
        const wsId = await a.page.evaluate(async (tid) => (await (window as any).volt['workspace:create']({ name: 'Team WS', teamId: tid })).id, team.id);
        const r = await a.page.evaluate((x) => (window as any).volt['import:source']({ workspaceId: x.ws, source: 'postman', filePath: x.file }), { ws: wsId, file });
        if (!r.success) throw new Error('seed ' + r.errorMessage);
        await sleep(15000);
      } finally { await a.close({ graceful: true }); }
      fs.rmSync(sd, { recursive: true, force: true });
      for (let i = 0; i < N; i++) for (const s of sides) {
        const l = load(); const app = await launch({ appDir: appDirOf(s), env: { VOLT_API_URL: api } });
        try {
          if (!(await loginViaApp(app.page, { apiUrl: api, email, password: PW, name: 'Meas' }))) throw new Error('login failed');
          await sleep(5000); // pull of team ws
          const r = await measure(app); (results['signed-in'] ??= { A: [], B: [] })[s].push({ ...r, load: l }); save(); console.log('signed-in', s, i, JSON.stringify(r));
        } finally { await app.close({ graceful: true }); }
      }
    } finally { await be.stop(); }
  }
  if (scen.includes('large')) {
    const seeds: Record<string, string> = {};
    for (const s of sides) { seeds[s] = path.join(os.tmpdir(), `f6large-${s}`); fs.rmSync(seeds[s], { recursive: true, force: true }); await seedLarge(s, seeds[s]); }
    for (let i = 0; i < N; i++) for (const s of sides) {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'f6run-')); fs.rmSync(d, { recursive: true }); fs.cpSync(seeds[s], d, { recursive: true });
      const l = load(); const app = await launch({ appDir: appDirOf(s), userDataDir: d });
      try { const r = await measure(app); (results['large'] ??= { A: [], B: [] })[s].push({ ...r, load: l }); save(); console.log('large', s, i, JSON.stringify(r)); } finally { await app.close({ graceful: true }); fs.rmSync(d, { recursive: true, force: true }); }
    }
    for (const s of sides) fs.rmSync(seeds[s], { recursive: true, force: true });
  }
  process.exit(0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
