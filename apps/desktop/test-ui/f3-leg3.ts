import { launch } from './launcher';
import { SCRATCH, sleep, st, env, volt, connect } from './f3-lib';
import { execFileSync } from 'node:child_process';
const s = st(), e = env(); const WS = s.ws.id;
(async () => { const app = await launch({ userDataDir: `${SCRATCH}/ud-L`, port: 9468, env: { VOLT_API_URL: e.plain } }); const p = app.page; const a = await connect('A'); const t0 = Date.now();
  for (let i = 0; i < 9; i++) { await sleep(10000); console.log(`t+${Math.round((Date.now() - t0) / 1000)} A boards`, JSON.stringify((await volt(a.page, 'chain:list', { workspaceId: WS })).v.map((b: any) => b.name)), 'L sync', JSON.stringify((await volt(p, 'sync:status', {})).v).slice(0, 110), execFileSync('sqlite3', [`${SCRATCH}/ud-L/volt.db`, `select group_concat(name||':'||dirty,',') from chain_boards`], { encoding: 'utf8' }).trim()); }
  await a.browser.close(); await app.close(); })();
