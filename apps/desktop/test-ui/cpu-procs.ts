// Per-process idle CPU-time deltas for a launched target (diagnostic).
//   tsx test-ui/cpu-procs.ts [--target <bin>] [--large] [--idle 60] [--settle 15]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, dismissDialogs, processTree } from './launcher';
import { postmanCollection } from './measure';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const target = arg('--target') ?? 'dev';
const idle = +(arg('--idle') ?? 60);
const settle = +(arg('--settle') ?? 15);

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-cpuprocs-'));
  try {
    if (process.argv.includes('--large')) {
      const file = path.join(dir, 'c.json');
      fs.writeFileSync(file, postmanCollection(5000));
      const s = await launch({ target, userDataDir: dir });
      await s.page.evaluate(async (f) => {
        const v = (window as any).volt;
        const ws = await v['workspace:list']({});
        const id = ws.personal[0]?.id ?? (await v['workspace:create']({ name: 'Perf Workspace' })).id;
        await v['import:source']({ workspaceId: id, source: 'postman', filePath: f });
      }, file);
      await s.close({ graceful: true });
    }
    const app = await launch({ target, userDataDir: dir });
    try {
      await dismissDialogs(app.page);
      await new Promise((r) => setTimeout(r, settle * 1000));
      const a = processTree(app.pid);
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, idle * 1000));
      const b = processTree(app.pid);
      const wall = (Date.now() - t0) / 1000;
      const before = new Map(a.map((p) => [p.pid, p.cpuSec]));
      let tot = 0;
      for (const p of b) {
        const d = p.cpuSec - (before.get(p.pid) ?? p.cpuSec);
        tot += d;
        const kind = /--type=([\w-]+)/.exec(p.command)?.[1] ?? (/Chita|Electron/.test(p.command.split(' ')[0]) ? 'main' : 'shim');
        console.log(`${String(p.pid).padEnd(7)} ${kind.padEnd(14)} ${(d / wall * 100).toFixed(2)}%  (${d.toFixed(2)}s over ${wall.toFixed(0)}s)`);
      }
      console.log(`TOTAL ${(tot / wall * 100).toFixed(2)}%  loadavg ${os.loadavg().map((n) => n.toFixed(1)).join(' ')}`);
    } finally { await app.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
main().catch((e) => { console.error(e); process.exit(1); });
