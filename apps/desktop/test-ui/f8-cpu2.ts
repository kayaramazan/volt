import './f8-env';
import http from 'node:http';
import { launch, processTree } from './launcher';
import { round } from './measure';
import { cpuPercentFromDeltas } from './cpu';
import { SCRATCH, sleep, env, volt } from './f8-lib';
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
(async () => { const app = await launch({ userDataDir: `${SCRATCH}/ud-cpu-${Date.now()}`, env: { VOLT_API_URL: env().plain } }); const p = app.page; await p.evaluate('window.__name=(f)=>f'); await sleep(20000);
  const load = () => require('node:os').loadavg()[0].toFixed(1);
  const r0 = processTree(app.pid), t0 = Date.now(); await sleep(60000); const r1 = processTree(app.pid);
  console.log('signed-out idle CPU 60s %', round(cpuPercentFromDeltas(r0, r1, (Date.now() - t0) / 1000), 2), 'load', load());
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end('{"ok":true}'); }).listen(9777, '127.0.0.1');
  const ts: number[] = []; for (let i = 0; i < 20; i++) { const t = performance.now(); const r: any = await volt(p, 'request:send', { inFlightId: 'f' + i, request: { method: 'GET', url: 'http://127.0.0.1:9777/x', headers: {}, body: { type: 'none' } } }); ts.push(Math.round(performance.now() - t)); if (i === 0) console.log('send ok?', r.ok, JSON.stringify(r).slice(0, 100)); }
  console.log('send ms (20):', JSON.stringify(ts), 'median', median(ts), 'load', load()); srv.close(); await app.close(); process.exit(0); })();
