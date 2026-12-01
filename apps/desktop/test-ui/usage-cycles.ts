// Heavy-usage memory test (roadmap 3.2 "yoğun kullanım sonrası boşta bellek",
// F0.5 P-02/P-03): 3 cycles of 20 sends to a local mock returning small,
// 1, 3 and 5 MB JSON bodies, switching across the 20 open tabs, then 60 s
// idle. Physical footprint per process role is taken at the end of each idle.
// Target: a plateau, <= 5% growth per cycle.
//
//   tsx test-ui/usage-cycles.ts [--app-dir <dir>] [--cycles 3] [--idle 60]
//
// --app-dir points electron at another built app dir (dev target only), e.g.
// an isolated build of the working tree. Always uses a fresh temp user-data
// dir; never touches the installed app or its data. Results go to stdout only.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { dismissDialogs, launch, processTree, type LaunchedApp } from './launcher';
import { mainPidOf, parseFootprintMB, roleOf, round, type Role } from './measure';
import { execFileSync } from 'node:child_process';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

/** JSON array of records, close to `bytes` long. */
function jsonBody(bytes: number): Buffer {
  const rec = (i: number) =>
    JSON.stringify({ id: 1_000_000_000_000 + i, name: `item ${i}`, tags: ['alpha', 'beta'], score: i * 0.5, active: i % 2 === 0 });
  const parts: string[] = [];
  let len = 2;
  for (let i = 0; len < bytes; i++) {
    const r = rec(i);
    parts.push(r);
    len += r.length + 1;
  }
  return Buffer.from(`[${parts.join(',')}]`);
}

const SIZES: Array<[string, number]> = [
  ['small', 2_000],
  ['1mb', 1024 * 1024],
  ['3mb', 3 * 1024 * 1024],
  ['5mb', 5 * 1024 * 1024],
];

async function startMock(): Promise<{ url: string; close: () => Promise<void> }> {
  const bodies = new Map(SIZES.map(([k, n]) => [`/${k}`, jsonBody(n)]));
  const srv = http.createServer((req, res) => {
    const body = bodies.get((req.url ?? '').split('?')[0]!);
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length });
    res.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => srv.close(() => r())) };
}

function footprintMB(pid: number): number {
  try {
    const out = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return parseFootprintMB(out) ?? 0;
  } catch {
    return 0;
  }
}

function footprintByRole(app: LaunchedApp): Record<Role | 'total', number> {
  const rows = processTree(app.pid);
  const mainPid = mainPidOf(app.pid, rows);
  const mem: Record<Role | 'total', number> = { main: 0, renderer: 0, gpu: 0, other: 0, total: 0 };
  for (const p of rows) {
    // The npm/electron shim in dev is not part of the app.
    if (p.pid !== mainPid && !/--type=/.test(p.command)) continue;
    const mb = footprintMB(p.pid);
    mem[roleOf(p, mainPid)] += mb;
    mem.total += mb;
  }
  for (const k of Object.keys(mem) as (keyof typeof mem)[]) mem[k] = round(mem[k]);
  return mem;
}

const NAMES = Array.from({ length: 20 }, (_, i) => `Perf ${String(i + 1).padStart(2, '0')} ${SIZES[i % 4]![0]}`);

async function seed(app: LaunchedApp, base: string) {
  await app.page.evaluate(
    async ({ base, names }) => {
      const v = (window as any).volt;
      const ws = await v['workspace:list']({});
      const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'Perf Workspace' })).id;
      for (const name of names) {
        const size = name.split(' ').pop();
        await v['apiRequest:create']({ workspaceId: id, collectionId: null, name, method: 'GET', url: `${base}/${size}` });
      }
    },
    { base, names: NAMES },
  );
  await app.page.reload();
  await app.page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
  await dismissDialogs(app.page);
  const offline = app.page.getByText('Continue offline');
  if (await offline.count()) {
    await offline.first().evaluate((el: HTMLElement) => el.click());
    await sleep(800);
  }
  const skip = app.page.getByText('Skip and explore on my own');
  if (await skip.count()) await skip.first().evaluate((el: HTMLElement) => el.click());
  await app.page.getByText(NAMES[0]!, { exact: true }).first().waitFor({ timeout: 15_000 });
}

async function openTab(app: LaunchedApp, name: string) {
  await app.page.getByText(name, { exact: true }).first().evaluate((el: HTMLElement) => el.click());
  await sleep(150);
}

/** Send the open tab with Cmd+Enter and wait until its response is shown. */
async function newestHistoryId(app: LaunchedApp): Promise<string | null> {
  return app.page.evaluate(async () => {
    const v = (window as any).volt;
    const ws = await v['workspace:list']({});
    const id = ws.personal[0]?.id;
    const h = await v['history:list']({ workspaceId: id, limit: 1 });
    return h.entries[0]?.id ?? null;
  });
}

async function sendOpenTab(app: LaunchedApp) {
  const { page } = app;
  const before = await newestHistoryId(app);
  await page.keyboard.press('Meta+Enter');
  const deadline = Date.now() + 60_000;
  while ((await newestHistoryId(app)) === before) {
    if (Date.now() > deadline) throw new Error('send did not complete');
    await sleep(100);
  }
  await page.waitForFunction(() => !document.querySelector('.volt-indeterminate-bar'), undefined, { timeout: 60_000 });
  await sleep(300); // let the viewer render the body
}

async function main() {
  const cycles = Number(arg('cycles', '3'));
  const idle = Number(arg('idle', '60'));
  const appDir = arg('app-dir');
  const mock = await startMock();
  const app = await launch({ target: 'dev', appDir });
  const results: Array<{ cycle: number; mem: Record<Role | 'total', number> }> = [];
  try {
    await seed(app, mock.url);
    await sleep(5_000);
    results.push({ cycle: 0, mem: footprintByRole(app) });
    console.log(`cycle 0 (seeded, before use): ${JSON.stringify(results[0]!.mem)}`);
    for (let c = 1; c <= cycles; c++) {
      const t0 = Date.now();
      for (const name of NAMES) {
        await openTab(app, name);
        await sendOpenTab(app);
      }
      // Switch across all open tabs (bodies reload from main on return).
      for (let pass = 0; pass < 2; pass++) {
        for (const name of NAMES) {
          await openTab(app, name);
          await sleep(250);
        }
      }
      console.log(`cycle ${c}: sends + tab switches took ${Math.round((Date.now() - t0) / 1000)} s; idle ${idle} s`);
      await sleep(idle * 1000);
      const mem = footprintByRole(app);
      results.push({ cycle: c, mem });
      console.log(`cycle ${c} after idle: ${JSON.stringify(mem)}`);
    }
  } finally {
    await app.close({ graceful: true });
    await mock.close();
  }
  const pad = (s: string | number, n: number) => String(s).padEnd(n);
  console.log(`\n${pad('cycle', 7)}${pad('main', 9)}${pad('renderer', 10)}${pad('gpu', 8)}${pad('other', 8)}${pad('total', 9)}renderer growth`);
  for (let i = 0; i < results.length; i++) {
    const { cycle, mem } = results[i]!;
    const prev = i > 1 ? results[i - 1]!.mem.renderer : null;
    const growth = prev ? `${round(((mem.renderer - prev) / prev) * 100)}%` : '';
    console.log(`${pad(cycle, 7)}${pad(mem.main, 9)}${pad(mem.renderer, 10)}${pad(mem.gpu, 8)}${pad(mem.other, 8)}${pad(mem.total, 9)}${growth}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
