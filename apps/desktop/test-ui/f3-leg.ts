// Part2: true-first-start-with-legacy-data equivalent. Fresh profile L (user A), legacy localStorage seeded, import flag removed, restart.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { launch } from './launcher';
import { SCRATCH, sleep, st, env, volt, login, shot, text, seed } from './f3-lib';
const sql = (db: string, q: string) => execFileSync('sqlite3', [db, q], { encoding: 'utf8' }).trim();
const s = st(), e = env(), sd = seed(); const WS = s.ws.id; const dL = `${SCRATCH}/ud-L`;
const nodes = (n: number, pre: string) => Array.from({ length: n }, (_, i) => ({ id: `${pre}${i}`, requestId: sd.ids[i % 4], x: (i % 20) * 300, y: Math.floor(i / 20) * 200, extracts: [] }));
const edges = (n: number, pre: string) => Array.from({ length: n - 1 }, (_, i) => ({ id: `${pre}e${i}`, source: `${pre}${i}`, target: `${pre}${i + 1}` }));
const now = Date.now();
const payload = { state: { chains: {
  big: { id: 'big', workspaceId: WS, name: 'Legacy Big400', createdAt: now - 5000, updatedAt: now - 1000, board: { nodes: nodes(400, 'b'), edges: edges(400, 'b'), stopOnFailure: true, failOnHttpError: true } },
  noflags: { id: 'noflags', workspaceId: WS, name: 'Legacy NoFlags', createdAt: now - 4000, updatedAt: now - 2000, board: { nodes: nodes(3, 'n'), edges: edges(3, 'n') } },
  small: { id: 'small', workspaceId: WS, name: 'Legacy Small', createdAt: now - 3000, updatedAt: now - 3000, board: { nodes: nodes(2, 's'), edges: edges(2, 's'), stopOnFailure: false, failOnHttpError: true } },
}, activeChain: { [WS]: 'small' } }, version: 1 };
const L = (o = {}) => launch({ userDataDir: dL, port: 9468, env: { VOLT_API_URL: e.plain }, ...o });
(async () => { const step = process.argv[2] ?? 'all';
  if (step === 'all' || step === 'prep') {
    fs.rmSync(dL, { recursive: true, force: true }); let app = await L(); await app.page.evaluate('window.__name=(f)=>f'); await login(app.page, s.A.email, s.pw); await sleep(9000);
    await app.page.evaluate((p) => { localStorage.setItem('volt:chain-boards', JSON.stringify(p)); localStorage.removeItem('volt:chain-import.v1'); }, payload);
    console.log('boards after first (legacy-free) start', JSON.stringify((await volt(app.page, 'chain:list', { workspaceId: WS })).v.map((b: any) => b.name)));
    await app.close({ graceful: true }); await sleep(2000);
    console.log('flag before', sql(`${dL}/volt.db`, `SELECT key||'='||value FROM app_state WHERE key LIKE 'chain.%'`)); sql(`${dL}/volt.db`, `DELETE FROM app_state WHERE key='chain.migrated.v1'`); }
  if (step === 'all' || step === 'start1') {
    const app = await L(); await app.page.evaluate('window.__name=(f)=>f'); await sleep(10000);
    const list = (await volt(app.page, 'chain:list', { workspaceId: WS })).v; console.log('START1 boards', JSON.stringify(list.map((b: any) => [b.name, b.nodeCount])));
    const t = await text(app.page); console.log('toast/dialog text visible?', /migrat|import|older chains/i.test(t), 'dialogs', await app.page.locator('[role=dialog]').count());
    console.log('sync', JSON.stringify((await volt(app.page, 'sync:status', {})).v)); await shot(app.page, 'leg-start1');
    for (const b of list) { const g = (await volt(app.page, 'chain:get', { id: b.id })).v; console.log(b.name, 'flags', g.board.stopOnFailure, g.board.failOnHttpError, 'dirty?', JSON.stringify(Object.keys(g)).slice(0, 120)); }
    console.log('db', sql(`${dL}/volt.db`, `SELECT name||' dirty='||dirty||' rev='||remote_revision||' nodes='||node_count FROM chain_boards`));
    await app.close({ graceful: true }); await sleep(1500); }
  if (step === 'all' || step === 'start2') {
    const app = await L(); await app.page.evaluate('window.__name=(f)=>f'); await sleep(8000);
    console.log('START2 boards', JSON.stringify((await volt(app.page, 'chain:list', { workspaceId: WS })).v.map((b: any) => b.name))); await app.close({ graceful: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
