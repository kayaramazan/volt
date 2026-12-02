// Upgrade-merge simulation: two fresh profiles (user A / user B, same team workspace) each hold local mocks for the same synced collection
// as an older build leaves them (collections.mocks set directly, dirty=0, no `mocks` entry in sync.backfill.<ws>), then both sync concurrently.
import { execFileSync } from 'node:child_process';
import { launch } from './launcher';
import { SCRATCH, sleep, st, env, volt, login, shot } from './f3-lib';
import fs from 'node:fs';
const sql = (db: string, q: string) => execFileSync('sqlite3', [db, q], { encoding: 'utf8' }).trim();
const mk = (id: string, name: string, path: string, body: string) => ({ id, name, method: 'GET', pathPattern: path, enabled: true, status: 200, headers: [], contentType: 'text/plain', body, delayMs: 0 });
const WS = () => st().ws.id;
const mocksOf = async (p: any, col: string) => ((await volt(p, 'collection:list', { workspaceId: WS() })).v.find((c: any) => c.name === col)?.mocks ?? []).map((m: any) => `${m.name}:${m.body}`).sort();
(async () => { const s = st(); const e = env();
  const dX = `${SCRATCH}/ud-X`, dY = `${SCRATCH}/ud-Y`; fs.rmSync(dX, { recursive: true, force: true }); fs.rmSync(dY, { recursive: true, force: true });
  // 1. A (existing app) creates MergeCol (mocks empty) on the server
  const { connect } = await import('./f3-lib'); const a = await connect('A');
  const col: any = (await volt(a.page, 'collection:create', { workspaceId: WS(), name: 'MergeCol', parentId: null })).v; await sleep(8000);
  // 2. fresh profiles sign in and fully sync
  const run = async (dir: string, port: number, who: 'A' | 'B') => { const app = await launch({ userDataDir: dir, port, env: { VOLT_API_URL: e.plain } }); await app.page.evaluate('window.__name=(f)=>f'); await login(app.page, s[who].email, s.pw); return app; };
  let X = await run(dX, 9466, 'A'), Y = await run(dY, 9467, 'B'); await sleep(9000);
  console.log('X has MergeCol', (await volt(X.page, 'collection:list', { workspaceId: WS() })).v.some((c: any) => c.name === 'MergeCol'), 'Y', (await volt(Y.page, 'collection:list', { workspaceId: WS() })).v.some((c: any) => c.name === 'MergeCol'));
  await X.close({ graceful: true }); await Y.close({ graceful: true }); await sleep(1500);
  // 3. simulate pre-upgrade state
  const S = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009';
  const xm = [mk('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'X-only', '/x', 'bodyX'), mk(S, 'Shared', '/shared', 'X-version')];
  const ym = [mk('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'Y-only', '/y', 'bodyY'), mk(S, 'Shared', '/shared', 'Y-version')];
  for (const [d, m] of [[dX, xm], [dY, ym]] as const) { const db = `${d}/volt.db`;
    sql(db, `UPDATE collections SET mocks='${JSON.stringify(m).replace(/'/g, "''")}', dirty=0 WHERE name='MergeCol'`);
    const k = sql(db, `SELECT key FROM app_state WHERE key LIKE 'sync.backfill.${WS()}'`); const cur = JSON.parse(sql(db, `SELECT value FROM app_state WHERE key='${k}'`));
    sql(db, `UPDATE app_state SET value='${JSON.stringify(cur.filter((t: string) => t !== 'mocks'))}' WHERE key='${k}'`); sql(db, `DELETE FROM app_state WHERE key='mocks.pending'`);
    console.log(d.split('/').pop(), 'pre-state:', sql(db, `SELECT dirty||'|'||remote_revision||'|'||length(mocks) FROM collections WHERE name='MergeCol'`), sql(db, `SELECT value FROM app_state WHERE key='${k}'`)); }
  // 4. both start together against the new backend
  [X, Y] = await Promise.all([launch({ userDataDir: dX, port: 9466, env: { VOLT_API_URL: e.plain } }), launch({ userDataDir: dY, port: 9467, env: { VOLT_API_URL: e.plain } })]);
  await X.page.evaluate('window.__name=(f)=>f'); await Y.page.evaluate('window.__name=(f)=>f'); await sleep(20000);
  for (const [n, a_] of [['X', X], ['Y', Y]] as const) { console.log(n, 'mocks', await mocksOf(a_.page, 'MergeCol'), 'conflicts', JSON.stringify((await volt(a_.page, 'conflict:list', { workspaceId: WS() })).v), 'banner/text', /overwritten|Conflict/.test(await a_.page.evaluate(() => document.body.innerText))); await shot(a_.page, `merge-${n}`); }
  console.log('A app mocks', await mocksOf(a.page, 'MergeCol'), 'conflicts', JSON.stringify((await volt(a.page, 'conflict:list', { workspaceId: WS() })).v));
  console.log('X/Y db', sql(`${dX}/volt.db`, `SELECT dirty||'|'||length(mocks) FROM collections WHERE name='MergeCol'`), sql(`${dY}/volt.db`, `SELECT dirty||'|'||length(mocks) FROM collections WHERE name='MergeCol'`));
  // server truth
  const r = await fetch(`${s.api}/api/sync/pull?workspaceId=${WS()}&since=0&tables=collection`, { headers: { authorization: `Bearer ${s.A.token}` } }); const j: any = await r.json(); const mc = (j.changes ?? []).filter((c: any) => c.table === 'collection' && c.data?.name === 'MergeCol').pop(); console.log('server MergeCol mocks', (mc?.data?.mocks ?? []).map((m: any) => `${m.name}:${m.body}`));
  await X.close(); await Y.close(); await a.browser.close(); })().catch((e) => { console.error(e); process.exit(1); });
