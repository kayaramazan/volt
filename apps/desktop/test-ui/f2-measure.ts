// F2 resource check on a running app: footprint per role before/after 20 open/close cycles of the Teams modal
// (members expanded) and 60 s idle CPU. tsx test-ui/f2-measure.ts <who>
import { execFileSync } from 'node:child_process';
import { processTree, listProcs } from './launcher';
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const parseFootprintMB = (o: string) => { const m = o.match(/Footprint:\s+([\d.]+)\s*(KB|MB|GB)/i); if (!m) return 0; const n = parseFloat(m[1]); const u = m[2].toUpperCase(); return u === 'KB' ? n / 1024 : u === 'GB' ? n * 1024 : n; };
const roleOf = (p: { pid: number; command: string }, rootPid: number) => p.pid === rootPid ? 'main' : /--type=renderer/.test(p.command) ? 'renderer' : /--type=gpu-process/.test(p.command) ? 'gpu' : 'other';
import { connect, openTeams, sleep, PORTS, type Who } from './f2-lib';
const who = (process.argv[2] ?? 'A') as Who;
const rows = () => listProcs();
const root = rows().find((p) => p.command.includes(`--remote-debugging-port=${PORTS[who]}`) && !p.command.includes('--type='))!;
function mem() { const out: Record<string, number> = { total: 0 }; for (const p of processTree(root.pid, rows())) { let mb = 0; try { mb = parseFootprintMB(execFileSync('footprint', ['-p', String(p.pid)], { encoding: 'utf8' })); } catch {} const r = roleOf(p, root.pid); out[r] = (out[r] ?? 0) + mb; out.total += mb; } for (const k in out) out[k] = round(out[k]); return out; }
const cpuSec = () => processTree(root.pid, rows()).reduce((a, p) => a + p.cpuSec, 0);
(async () => {
  const { page, browser } = await connect(who);
  await page.keyboard.press('Escape'); await sleep(1000);
  console.log('before', JSON.stringify(mem()));
  for (let i = 0; i < 20; i++) { await openTeams(page); const h = page.getByText(/Members \(\d+\)/).first(); if (await h.count()) { await h.click(); await sleep(300); } await page.keyboard.press('Escape'); await sleep(300); }
  await sleep(2000); console.log('after 20 cycles', JSON.stringify(mem()));
  const t0 = Date.now(), c0 = cpuSec(); await sleep(60000); const c1 = cpuSec();
  console.log('idle CPU avg % (60s, all procs):', round(((c1 - c0) / ((Date.now() - t0) / 1000)) * 100), 'load', require('node:os').loadavg()[0].toFixed(1));
  console.log('after idle', JSON.stringify(mem()));
  await browser.close(); })();
