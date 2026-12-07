// Resource measurement (roadmap section 3.2): physical footprint per process
// (macOS `footprint`, not RSS), idle CPU as a CPU-time delta over the idle
// window (`ps time=`; %cpu is a decayed average and flaps), and startup time.
//
//   tsx test-ui/measure.ts [--save] [--idle 60] [--scenarios logged-out,logged-in,large-workspace,sync-large]
//                          [--target dev|/path/to/binary] [--requests 5000]
//
// `sync-large` (dev build only) brings up a throwaway backend, has user A push
// a 5,000-request team workspace through the app (chunked push, P-01) while
// user B is online (B's live pulls are counted through a local proxy), then a
// fresh client of user B pulls it cold. Reports time, peak main-process
// footprint and longest UI frame gap for each. Its result is saved
// under the top-level `syncLarge` key (it is a dev-build measurement).
//
// Default mode compares with docs/perf-baseline.json and exits 1 on a breach.
import { execFileSync, execFile } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cpuPercentFromDeltas } from './cpu';
import { startBackend } from '../../backend/scripts/dev-backend';
import {
  launch, dismissDialogs, processTree, credentialsFromEnv, loginViaApp,
  isPackaged, resolveTarget, REPO_DIR, type LaunchedApp, type ProcRow,
} from './launcher';

export type Role = 'main' | 'renderer' | 'gpu' | 'other';
export interface Numbers {
  startupMs: number;
  memMB: Record<Role | 'total', number>;
  /** avg: (delta CPU time / delta wall time) over the idle window; max: highest 2 s `ps %cpu` sample. */
  cpu: { avg: number; max: number; samples: number; method: 'cputime-delta' };
}
export interface PhaseResult {
  totalMs: number;
  peakMainMB: number;
  peakRendererMB: number;
  /** Longest gap between animation frames in the renderer while syncing. */
  maxFrameGapMs: number;
  /** Longest renderer main-thread task reported by the longtask observer. */
  longestLongTaskMs: number;
}
export interface SyncLarge {
  date: string;
  commit: string;
  target: string;
  mode: 'team-workspace, users A and B on separate user-data dirs';
  notes: string[];
  /** Workspace size B pulled. */
  requests: number;
  rows: number;
  /** Size of the workspace A pushed through the app (all of it since P-01). */
  pushRows: number;
  pushRequests: number;
  pullRows: number;
  seedMs: number;
  startMainMB: number;
  idleFrameGapMs: number;
  push: PhaseResult & { rowsPerSec: number; pushRequests: number };
  /** B online during A's push: SSE-triggered (coalesced) pulls plus 30 s ticks. */
  live: PhaseResult & { pulls: number; catchUpAfterPushMs: number };
  pull: PhaseResult & { rowsPerSec: number };
}
export interface Report {
  date: string;
  commit: string;
  target: string;
  idleSeconds: number;
  scenarios: Record<string, Numbers | { skipped: string }>;
  syncLarge?: SyncLarge | { skipped: string };
}


/** The Electron main process: in dev the launched pid is the npm shim, not the app. */
export function mainPidOf(rootPid: number, rows = processTree(rootPid)): number {
  const m = rows.find((p) => !/--type=/.test(p.command) && /Electron|Chita/.test(p.command.split(' ')[0]) && !/node_modules\/\.bin\//.test(p.command));
  return m?.pid ?? rootPid;
}

const BASELINE = path.join(REPO_DIR, 'docs', 'perf-baseline.json');

export function parseFootprintMB(out: string): number | null {
  const m = out.match(/Footprint:\s+([\d.]+)\s*(KB|MB|GB)/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  return unit === 'KB' ? n / 1024 : unit === 'GB' ? n * 1024 : n;
}

export function roleOf(p: ProcRow, rootPid: number): Role {
  if (p.pid === rootPid) return 'main';
  if (/--type=renderer/.test(p.command)) return 'renderer';
  if (/--type=gpu-process/.test(p.command)) return 'gpu';
  return 'other';
}

function footprintMB(pid: number): number {
  try {
    const out = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return parseFootprintMB(out) ?? 0;
  } catch {
    return 0; // process exited between listing and sampling
  }
}

export function round(n: number, d = 1): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

async function measure(app: LaunchedApp, idleSec: number): Promise<Numbers> {
  await dismissDialogs(app.page);
  await new Promise((r) => setTimeout(r, 15000)); // settle after startup
  const cpuSamples: number[] = [];
  const startRows = processTree(app.pid);
  const t0 = Date.now();
  const end = t0 + idleSec * 1000;
  do {
    cpuSamples.push(processTree(app.pid).reduce((s, p) => s + p.cpu, 0));
    await new Promise((r) => setTimeout(r, 2000));
  } while (Date.now() < end);
  const endRows = processTree(app.pid);
  const avg = cpuPercentFromDeltas(startRows, endRows, (Date.now() - t0) / 1000);

  const mem: Record<Role | 'total', number> = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 };
  const mainPid = mainPidOf(app.pid, endRows);
  for (const p of endRows) {
    const mb = footprintMB(p.pid);
    mem[roleOf(p, mainPid)] += mb;
    mem.total += mb;
  }
  for (const k of Object.keys(mem) as (keyof typeof mem)[]) mem[k] = round(mem[k]);
  return {
    startupMs: Math.round(app.startupMs),
    memMB: mem,
    cpu: {
      avg: round(avg, 2),
      max: round(Math.max(...cpuSamples), 2),
      samples: cpuSamples.length,
      method: 'cputime-delta',
    },
  };
}

export function postmanCollection(requests: number): string {
  const perFolder = 100;
  const items = [];
  for (let f = 0; f < Math.ceil(requests / perFolder); f++) {
    const item = [];
    for (let i = 0; i < perFolder && f * perFolder + i < requests; i++) {
      const n = f * perFolder + i;
      item.push({
        name: `Request ${n}`,
        request: {
          method: ['GET', 'POST', 'PUT', 'DELETE'][n % 4],
          header: [{ key: 'Accept', value: 'application/json' }],
          url: { raw: `https://example.com/api/v1/resource/${n}?page=1`, protocol: 'https', host: ['example', 'com'], path: ['api', 'v1', 'resource', String(n)] },
          body: n % 4 === 1 ? { mode: 'raw', raw: JSON.stringify({ id: n, name: `item ${n}` }) } : undefined,
        },
      });
    }
    items.push({ name: `Folder ${f}`, item });
  }
  return JSON.stringify({
    info: { name: 'Perf 5k', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: items,
  });
}

async function seedLarge(target: string, dir: string, requests: number) {
  const file = path.join(dir, 'perf-collection.json');
  fs.writeFileSync(file, postmanCollection(requests));
  const app = await launch({ target, userDataDir: dir });
  try {
    const res = await app.page.evaluate(async (filePath) => {
      const v = (window as any).volt;
      const ws = await v['workspace:list']({});
      const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'Perf Workspace' })).id;
      return v['import:source']({ workspaceId: id, source: 'postman', filePath });
    }, file);
    if (!res.success) throw new Error(`seed import failed: ${res.errorMessage}`);
    console.log(`seeded: ${JSON.stringify(res.summary)}`);
  } finally {
    await app.close({ graceful: true });
  }
  fs.rmSync(file, { force: true });
}

// ── sync-large ────────────────────────────────────────────────────────────

const PASSWORD = 'Passw0rd!-ui-test';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rest<T>(apiUrl: string, method: string, p: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiUrl}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : null) as T;
}

function footprintAsync(pid: number): Promise<number> {
  return new Promise((resolve) => {
    execFile('footprint', ['-p', String(pid)], { encoding: 'utf8' }, (err, out) => resolve(err ? 0 : (parseFootprintMB(out) ?? 0)));
  });
}

/** Samples main + renderer footprint every second until stopped. Bounded by test duration. */
class FootprintSampler {
  readonly samples: { t: number; main: number; renderer: number }[] = [];
  private stopped = false;
  private loop: Promise<void>;
  constructor(private rootPid: number) {
    this.loop = this.run();
  }
  private async run() {
    while (!this.stopped) {
      const rows = processTree(this.rootPid);
      const mainPid = mainPidOf(this.rootPid, rows);
      const rendPids = rows.filter((p) => /--type=renderer/.test(p.command)).map((p) => p.pid);
      const [main, ...rend] = await Promise.all([mainPid, ...rendPids].map(footprintAsync));
      this.samples.push({ t: Date.now(), main, renderer: rend.reduce((a, b) => a + b, 0) });
      await sleep(1000);
    }
  }
  async stop() {
    this.stopped = true;
    await this.loop;
  }
  peak(from: number, to: number) {
    const w = this.samples.filter((s) => s.t >= from && s.t <= to);
    return {
      main: round(Math.max(0, ...w.map((s) => s.main))),
      renderer: round(Math.max(0, ...w.map((s) => s.renderer))),
    };
  }
}

// Injected as a string: tsx/esbuild would wrap named arrows in a `__name` helper that does not exist in the page.
const FRAME_OBSERVER_SRC = `(() => {
  if (window.__fz) return;
  const fz = (window.__fz = { max: 0, last: performance.now(), longTask: 0 });
  const tick = (t) => { fz.max = Math.max(fz.max, t - fz.last); fz.last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) fz.longTask = Math.max(fz.longTask, e.duration); })
      .observe({ entryTypes: ['longtask'] });
  } catch (e) {}
})()`;
async function installFrameObserver(page: LaunchedApp['page']) {
  await page.evaluate(FRAME_OBSERVER_SRC);
}
const resetFrameObserver = (page: LaunchedApp['page']) =>
  page.evaluate(() => {
    const fz = (window as any).__fz;
    fz.max = 0;
    fz.longTask = 0;
    fz.last = performance.now();
  });
const readFrameObserver = (page: LaunchedApp['page']) =>
  page.evaluate(() => {
    const fz = (window as any).__fz;
    // A frame that has not fired yet still counts as a gap.
    return { gap: Math.max(fz.max, performance.now() - fz.last), longTask: fz.longTask as number };
  });

function sqlCount(userDataDir: string, sql: string): number {
  try {
    return Number(execFileSync('sqlite3', ['-readonly', path.join(userDataDir, 'volt.db'), sql], { encoding: 'utf8' }).trim()) || 0;
  } catch {
    return 0; // db busy/not created yet
  }
}

/**
 * Pass-through HTTP proxy (SSE included) in front of the backend that counts
 * sync pull/push requests per workspace with timestamps, so the test can see
 * how many pulls a client ran. Test-only.
 */
async function countingProxy(target: string) {
  const t = new URL(target);
  const hits: { t: number; kind: 'pull' | 'push'; ws: string }[] = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname === '/api/sync/pull') hits.push({ t: Date.now(), kind: 'pull', ws: u.searchParams.get('workspaceId') ?? '' });
    if (u.pathname === '/api/sync/push') hits.push({ t: Date.now(), kind: 'push', ws: '' });
    const up = http.request(
      { host: t.hostname, port: t.port, path: req.url, method: req.method, headers: { ...req.headers, host: t.host } },
      (ur) => {
        res.writeHead(ur.statusCode ?? 502, ur.headers);
        ur.pipe(res);
      },
    );
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    count: (kind: 'pull' | 'push', from: number, to: number, ws?: string) =>
      hits.filter((h) => h.kind === kind && h.t >= from && h.t <= to && (ws === undefined || h.ws === ws)).length,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

async function runSyncLarge(target: string, requests: number): Promise<SyncLarge | { skipped: string }> {
  if (isPackaged(target) && !process.env.VOLT_ALLOW_PACKAGED_LOGIN)
    return { skipped: 'packaged build may share the real keychain service; run sync-large against the dev build' };
  const backend = await startBackend({ quiet: !process.env.VOLT_TEST_BACKEND_LOGS });
  const dirs: string[] = [];
  const apps: LaunchedApp[] = [];
  const samplers: FootprintSampler[] = [];
  const proxies: { close(): Promise<void> }[] = [];
  try {
    const api = backend.apiUrl;
    const emailA = `a-${Date.now()}@volt.test`;
    const emailB = `b-${Date.now()}@volt.test`;
    for (const [email, name] of [[emailA, 'User A'], [emailB, 'User B']]) {
      await rest(api, 'POST', '/api/auth/register', undefined, { email, name, password: PASSWORD });
    }
    const login = async (email: string) =>
      (await rest<{ sessionId: string }>(api, 'POST', '/api/auth/login', undefined, { email, password: PASSWORD })).sessionId;
    const tokA = await login(emailA);
    const tokB = await login(emailB);
    const team = await rest<{ id: string }>(api, 'POST', '/api/teams', tokA, { name: 'Perf Team' });
    const invite = await rest<{ code: string }>(api, 'POST', `/api/teams/${team.id}/invite`, tokA, { email: emailB });
    await rest(api, 'POST', `/api/teams/invite/${encodeURIComponent(invite.code)}/accept`, tokB);

    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-syncA-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-syncB-'));
    const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-syncC-'));
    dirs.push(dirA, dirB, dirC);

    // ── A: login, create the team workspace (empty)
    const proxyA = await countingProxy(api);
    proxies.push(proxyA);
    const a = await launch({ target, userDataDir: dirA, env: { VOLT_API_URL: proxyA.url } });
    apps.push(a);
    if (!(await loginViaApp(a.page, { apiUrl: proxyA.url, email: emailA, password: PASSWORD, name: 'User A' }))) throw new Error('A login failed');
    await dismissDialogs(a.page);
    await installFrameObserver(a.page);
    const sampA = new FootprintSampler(a.pid);
    samplers.push(sampA);
    const ws = await a.page.evaluate(async (teamId) => (await (window as any).volt['workspace:create']({ name: 'Perf Team WS', teamId })).id as string, team.id);

    // ── B: online before A pushes, behind a proxy that counts its pulls
    const proxyB = await countingProxy(api);
    proxies.push(proxyB);
    const b = await launch({ target, userDataDir: dirB, env: { VOLT_API_URL: proxyB.url } });
    apps.push(b);
    await dismissDialogs(b.page);
    if (!(await loginViaApp(b.page, { apiUrl: proxyB.url, email: emailB, password: PASSWORD, name: 'User B' }))) throw new Error('B login failed');
    await dismissDialogs(b.page);
    await installFrameObserver(b.page);
    const sampB = new FootprintSampler(b.pid);
    samplers.push(sampB);
    const wdeadline = Date.now() + 60_000;
    while (sqlCount(dirB, `select count(*) from workspaces where id='${ws}'`) < 1) {
      if (Date.now() > wdeadline) throw new Error('B never discovered the team workspace');
      await sleep(250);
    }
    await sleep(3000); // B's SSE stream is open
    await resetFrameObserver(a.page);
    await sleep(3000);
    const idleFrameGapMs = Math.round((await readFrameObserver(a.page)).gap);

    // ── A: import the full workspace locally; the app pushes it in chunks
    const file = path.join(dirA, 'perf-collection.json');
    fs.writeFileSync(file, postmanCollection(requests));
    const startMainMB = round(sampA.samples.at(-1)?.main ?? 0);
    const seedStart = Date.now();
    const res = await a.page.evaluate(
      (args) => (window as any).volt['import:source']({ workspaceId: args.ws, source: 'postman', filePath: args.file }),
      { ws, file },
    );
    if (!res.success) throw new Error(`seed import failed: ${res.errorMessage}`);
    // F3 phase-end: F3_EXTRA=1 adds 50 chain boards and 300 mocks (10 collections x 30) so the new tables are exercised.
    let extraRows = 0;
    if (process.env.F3_EXTRA) {
      const reqIds = execFileSync('sqlite3', ['-readonly', path.join(dirA, 'volt.db'), `select id from api_requests where workspace_id='${ws}' limit 6`], { encoding: 'utf8' }).trim().split('\n');
      await a.page.evaluate(async (args) => {
        const v = (window as any).volt;
        for (let i = 0; i < 50; i++) {
          const nodes = Array.from({ length: 6 }, (_, k) => ({ id: 'n' + k, requestId: args.reqIds[k], x: k * 300, y: 0, extracts: [] }));
          const edges = nodes.slice(1).map((n: any, k: number) => ({ id: 'e' + k, source: 'n' + k, target: n.id }));
          await v['chain:create']({ workspaceId: args.ws, name: 'Board ' + (i + 1), board: { nodes, edges, stopOnFailure: true, failOnHttpError: true } });
        }
        const cols = (await v['collection:list']({ workspaceId: args.ws })).slice(0, 10);
        for (const c of cols) {
          const mocks = Array.from({ length: 30 }, (_, k) => ({ id: crypto.randomUUID(), name: 'M' + k, method: 'GET', pathPattern: '/' + c.id.slice(0, 4) + '/' + k, enabled: k % 2 === 0, status: 200, headers: [], contentType: 'application/json', body: JSON.stringify({ k, pad: 'x'.repeat(400) }), delayMs: 0 }));
          await v['collection:update']({ id: c.id, mocks });
        }
      }, { ws, reqIds });
      extraRows = 50;
    }
    const pushStart = Date.now();
    await resetFrameObserver(a.page); // freezes from here on belong to the push
    await resetFrameObserver(b.page);
    const seedMs = pushStart - seedStart;
    fs.rmSync(file, { force: true });
    const rows = extraRows +
      sqlCount(dirA, `select count(*) from collections where workspace_id='${ws}'`) +
      sqlCount(dirA, `select count(*) from api_requests where workspace_id='${ws}'`) +
      sqlCount(dirA, `select count(*) from environments where workspace_id='${ws}'`);
    const reqRows = sqlCount(dirA, `select count(*) from api_requests where workspace_id='${ws}'`);
    const collRows = rows - extraRows - reqRows - sqlCount(dirA, `select count(*) from environments where workspace_id='${ws}'`);

    let serverRev = 0n;
    const deadline = Date.now() + 10 * 60_000;
    let errSince = 0;
    while (serverRev < BigInt(rows)) {
      if (Date.now() > deadline) throw new Error(`push timeout: server revision ${serverRev}/${rows}`);
      await sleep(250);
      const st = await a.page.evaluate(() => (window as any).volt['sync:status']({}));
      if (st.errorMessage) {
        errSince ||= Date.now();
        if (Date.now() - errSince > 20_000)
          throw new Error(`push of ${rows} rows fails: "${st.errorMessage}" (server revision ${serverRev})`);
      } else errSince = 0;
      const list = await rest<{ team: { id: string; currentRevision: string }[] }>(api, 'GET', '/api/workspaces', tokA);
      serverRev = BigInt(list.team.find((w) => w.id === ws)?.currentRevision ?? '0');
    }
    const pushEnd = Date.now();
    const fzA = await readFrameObserver(a.page);

    // ── B caught up live (SSE change events -> coalesced pulls)
    const ldeadline = Date.now() + 5 * 60_000;
    for (;;) {
      const n = sqlCount(dirB, `select count(*) from api_requests where workspace_id='${ws}'`);
      const c = sqlCount(dirB, `select count(*) from collections where workspace_id='${ws}'`);
      if (n >= reqRows && c >= collRows) break;
      if (Date.now() > ldeadline) throw new Error(`live pull timeout: B has ${n}/${reqRows} requests, ${c}/${collRows} collections`);
      await sleep(250);
    }
    const liveEnd = Date.now();
    const fzB = await readFrameObserver(b.page);
    await sleep(1100); // let the samplers take one more point
    const pa = sampA.peak(pushStart, pushEnd + 1100);
    const pbl = sampB.peak(pushStart, liveEnd + 1100);
    const push = {
      totalMs: pushEnd - pushStart,
      peakMainMB: pa.main,
      peakRendererMB: pa.renderer,
      maxFrameGapMs: Math.round(fzA.gap),
      longestLongTaskMs: Math.round(fzA.longTask),
      rowsPerSec: round((rows / (pushEnd - pushStart)) * 1000, 0),
      pushRequests: proxyA.count('push', pushStart, pushEnd),
    };
    const live = {
      totalMs: liveEnd - pushStart,
      catchUpAfterPushMs: Math.max(0, liveEnd - pushEnd),
      pulls: proxyB.count('pull', pushStart, liveEnd + 1000, ws),
      peakMainMB: pbl.main,
      peakRendererMB: pbl.renderer,
      maxFrameGapMs: Math.round(fzB.gap),
      longestLongTaskMs: Math.round(fzB.longTask),
    };

    // ── C: user B on a fresh device, cold pull of the whole workspace
    const cApp = await launch({ target, userDataDir: dirC, env: { VOLT_API_URL: api } });
    apps.push(cApp);
    await dismissDialogs(cApp.page);
    await installFrameObserver(cApp.page);
    const sampC = new FootprintSampler(cApp.pid);
    samplers.push(sampC);
    await sleep(2000);
    await resetFrameObserver(cApp.page);
    const pullStart = Date.now();
    if (!(await loginViaApp(cApp.page, { apiUrl: api, email: emailB, password: PASSWORD, name: 'User B' }))) throw new Error('C login failed');
    const pdeadline = Date.now() + 10 * 60_000;
    for (;;) {
      const n = sqlCount(dirC, `select count(*) from api_requests where workspace_id='${ws}'`);
      const c = sqlCount(dirC, `select count(*) from collections where workspace_id='${ws}'`);
      const bd = process.env.F3_EXTRA ? sqlCount(dirC, `select count(*) from chain_boards where workspace_id='${ws}'`) : 0;
      if (n >= reqRows && n + c + bd >= rows) break;
      if (Date.now() > pdeadline) throw new Error(`pull timeout: C has ${n} requests, ${c} collections`);
      await sleep(250);
    }
    const pullEnd = Date.now();
    const fzC = await readFrameObserver(cApp.page);
    await sleep(1100);
    const pc = sampC.peak(pullStart, pullEnd + 1100);
    const pull = {
      totalMs: pullEnd - pullStart,
      peakMainMB: pc.main,
      peakRendererMB: pc.renderer,
      maxFrameGapMs: Math.round(fzC.gap),
      longestLongTaskMs: Math.round(fzC.longTask),
      rowsPerSec: round((rows / (pullEnd - pullStart)) * 1000, 0),
    };
    return {
      date: new Date().toISOString(),
      commit: gitCommit(),
      target,
      mode: 'team-workspace, users A and B on separate user-data dirs',
      notes: [
        `push: A imports ${requests} requests and the app pushes all rows itself in chunks (<=200 changes / 1 MiB each, P-01); push.pushRequests counts POST /api/sync/push through a local proxy.`,
        'live: B is logged in during the push; live.pulls counts B\'s GET /api/sync/pull for the workspace from push start until B has every row (SSE-coalesced pulls plus any 30 s tick).',
        'pull: a fresh client of user B (new user-data dir) logs in after the push and pulls everything cold.',
        'frame gap: longest requestAnimationFrame interval in the renderer; idle gap is the same observer with nothing happening.',
      ],
      requests: reqRows,
      rows,
      pushRows: rows,
      pushRequests: reqRows,
      pullRows: rows,
      seedMs,
      startMainMB,
      idleFrameGapMs,
      push,
      live,
      pull,
    };
  } finally {
    await Promise.all(samplers.map((s) => s.stop().catch(() => undefined)));
    for (const app of apps) await app.close().catch(() => undefined);
    for (const p of proxies) await p.close().catch(() => undefined);
    await backend.stop();
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }
}

function gitCommit(): string {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

async function runScenario(name: string, target: string, idle: number, requests: number): Promise<Numbers | { skipped: string }> {
  if (name === 'logged-out') {
    const app = await launch({ target });
    try { return await measure(app, idle); } finally { await app.close(); }
  }
  if (name === 'logged-in') {
    const creds = credentialsFromEnv();
    if (!creds) return { skipped: 'VOLT_API_URL / VOLT_TEST_EMAIL / VOLT_TEST_PASSWORD not set' };
    if (isPackaged(target) && !process.env.VOLT_ALLOW_PACKAGED_LOGIN)
      return { skipped: 'packaged build may share the real keychain service; set VOLT_ALLOW_PACKAGED_LOGIN=1 for a build with isolation' };
    const app = await launch({ target, env: { VOLT_API_URL: creds.apiUrl } });
    try {
      if (!(await loginViaApp(app.page, creds))) return { skipped: 'login failed' };
      return await measure(app, idle);
    } finally { await app.close(); }
  }
  if (name === 'large-workspace') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-large-'));
    try {
      await seedLarge(target, dir, requests);
      const app = await launch({ target, userDataDir: dir });
      try { return await measure(app, idle); } finally { await app.close(); }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return { skipped: `unknown scenario ${name}` };
}

export interface Breach { scenario: string; metric: string; base: number; now: number; limit: number }

export function compare(base: Report, now: Report): { rows: string[]; breaches: Breach[] } {
  const rows: string[] = [];
  const breaches: Breach[] = [];
  const pad = (s: string | number, w: number) => String(s).padEnd(w);
  rows.push(`${pad('scenario', 17)}${pad('metric', 12)}${pad('baseline', 11)}${pad('now', 11)}${pad('limit', 11)}status`);
  for (const [name, n] of Object.entries(now.scenarios)) {
    const b = base.scenarios[name];
    if ('skipped' in n) { rows.push(`${pad(name, 17)}skipped: ${n.skipped}`); continue; }
    const checks: [string, number | undefined, number, number][] = [
      ['memory MB', b && !('skipped' in b) ? b.memMB.total : undefined, n.memMB.total, 1.05],
      ['startup ms', b && !('skipped' in b) ? b.startupMs : undefined, n.startupMs, 1.05],
    ];
    for (const [metric, bv, nv, k] of checks) {
      if (bv === undefined) { rows.push(`${pad(name, 17)}${pad(metric, 12)}${pad('-', 11)}${pad(nv, 11)}${pad('-', 11)}no baseline`); continue; }
      const limit = round(bv * k);
      const bad = nv > limit;
      if (bad) breaches.push({ scenario: name, metric, base: bv, now: nv, limit });
      rows.push(`${pad(name, 17)}${pad(metric, 12)}${pad(bv, 11)}${pad(nv, 11)}${pad(limit, 11)}${bad ? 'BREACH' : 'ok'}`);
    }
    const bad = n.cpu.avg > 0.5;
    if (bad) breaches.push({ scenario: name, metric: 'idle cpu %', base: 0, now: n.cpu.avg, limit: 0.5 });
    rows.push(`${pad(name, 17)}${pad('cpu avg %', 12)}${pad(b && !('skipped' in b) ? b.cpu.avg : '-', 11)}${pad(n.cpu.avg, 11)}${pad(0.5, 11)}${bad ? 'BREACH' : 'ok'}`);
  }
  return { rows, breaches };
}

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

async function main() {
  const idle = Number(arg('idle', '60'));
  const requests = Number(arg('requests', '5000'));
  const target = resolveTarget(arg('target'));
  const names = (arg('scenarios', 'logged-out,logged-in,large-workspace') as string).split(',');
  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR, encoding: 'utf8' }).trim(); } catch { /* ignore */ }

  const report: Report = { date: new Date().toISOString(), commit, target, idleSeconds: idle, scenarios: {} };
  for (const n of names) {
    console.error(`measuring ${n} (${target}, idle ${idle}s)...`);
    if (n === 'sync-large') report.syncLarge = await runSyncLarge(target, requests);
    else report.scenarios[n] = await runScenario(n, target, idle, requests);
  }
  console.log(JSON.stringify(report, null, 2));

  if (process.argv.includes('--save')) {
    // sync-large is a dev-build measurement: it lives under its own key and never
    // replaces (or is replaced by) the packaged-build scenarios.
    const { syncLarge, ...rest } = report;
    const old = fs.existsSync(BASELINE) ? (JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as Report) : undefined;
    let merged: Report = rest;
    if (names.length === 1 && names[0] === 'sync-large' && old) {
      merged = { ...old };
    } else if (old && old.target === rest.target) {
      merged = { ...rest, scenarios: { ...old.scenarios, ...rest.scenarios } };
    }
    const keep = syncLarge ?? old?.syncLarge;
    if (keep) merged.syncLarge = keep;
    fs.writeFileSync(BASELINE, JSON.stringify(merged, null, 2) + '\n');
    console.error(`saved ${BASELINE}`);
    return;
  }
  if (!fs.existsSync(BASELINE)) { console.error('no baseline; run with --save'); return; }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as Report;
  if (report.syncLarge) console.error(`\nsync-large: ${JSON.stringify(report.syncLarge)}`);
  if (base.target !== report.target) console.error(`note: baseline target is ${base.target}, now ${report.target}`);
  const { rows, breaches } = compare(base, report);
  console.error('\n' + rows.join('\n'));
  if (breaches.length) { console.error(`\n${breaches.length} breach(es) of roadmap 3.2`); process.exit(1); }
}

if (require.main === module || process.argv[1]?.endsWith('measure.ts')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
