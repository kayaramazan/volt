// phase 2 of the upgrade-merge sim: both pre-upgrade profiles start together and sync via the normal pull timer.
import { launch } from './launcher';
import { connect } from './f3-lib';
import { SCRATCH, sleep, st, env, volt, shot } from './f3-lib';
const WS = () => st().ws.id; const s = st(), e = env();
const mocksOf = async (p: any) => ((await volt(p, 'collection:list', { workspaceId: WS() })).v.find((c: any) => c.name === 'MergeCol')?.mocks ?? []).map((m: any) => `${m.name}:${m.body}`).sort().join(',');
const server = async () => { const r = await fetch(`${s.api}/api/sync/pull?workspaceId=${WS()}&since=0&tables=collection`, { headers: { authorization: `Bearer ${s.A.token}` } }); const j: any = await r.json(); const mc = (j.changes ?? []).filter((c: any) => c.table === 'collection' && c.data?.name === 'MergeCol').pop(); return (mc?.data?.mocks ?? []).map((m: any) => `${m.name}:${m.body}`).sort().join(','); };
(async () => {
  const [X, Y] = await Promise.all([launch({ userDataDir: `${SCRATCH}/ud-X`, port: 9466, env: { VOLT_API_URL: e.plain } }), launch({ userDataDir: `${SCRATCH}/ud-Y`, port: 9467, env: { VOLT_API_URL: e.plain } })]);
  const a = await connect('A'); const t0 = Date.now();
  for (let i = 0; i < 18; i++) { await sleep(10000); console.log(`t+${Math.round((Date.now() - t0) / 1000)}s X=[${await mocksOf(X.page)}] Y=[${await mocksOf(Y.page)}] A=[${await mocksOf(a.page)}] server=[${await server()}]`); if ((await server()).split(',').length >= 3 && (await mocksOf(X.page)) === (await mocksOf(Y.page))) break; }
  await sleep(8000);
  for (const [n, p] of [['X', X.page], ['Y', Y.page], ['A', a.page]] as const) { console.log(n, `[${await mocksOf(p)}]`, 'conflict rows', JSON.stringify((await volt(p, 'conflict:list', { workspaceId: WS() })).v), 'topbar', await p.evaluate(() => (document.body.innerText.match(/Synced|Conflict|Syncing…|Sync error|pending/) ?? [''])[0]), 'banner', /overwritten by/.test(await p.evaluate(() => document.body.innerText))); await shot(p, `merge2-${n}`); }
  await X.close(); await Y.close(); await a.browser.close(); })().catch((e) => { console.error(e); process.exit(1); });
