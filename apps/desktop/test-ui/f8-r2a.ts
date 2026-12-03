import './f8-env';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { startApp, stopApp, loginAs, sleep, volt, setSub, st, ud, SCRATCH } from './f8-lib';
(async () => { const s = st(); const who = process.argv[2] ?? 'OWN'; const name = `F8-r2-${who}`;
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 });
  stopApp(); const app = await startApp({ fresh: true, name }); const p = app.page; await loginAs(p, who); await sleep(4000);
  const ws = ((await volt(p, 'workspace:list')).v as any).team[0];
  const col: any = (await volt(p, 'collection:create', { workspaceId: ws.id, name: 'ColA', parentId: null })).v;
  const mocks = [{ id: crypto.randomUUID(), method: 'GET', path: '/a', status: 200, body: 'ok', headers: [], enabled: true, delayMs: 0 }];
  await volt(p, 'collection:update', { id: col.id, mocks });
  const rq: any = (await volt(p, 'apiRequest:create', { workspaceId: ws.id, collectionId: col.id, name: 'ReqA', method: 'GET', url: 'http://127.0.0.1:9777/x' })).v;
  const env: any = (await volt(p, 'env:create', { workspaceId: ws.id, name: 'EnvA', variables: [] })).v;
  const chain: any = (await volt(p, 'chain:create', { workspaceId: ws.id, name: 'ChainA' })).v;
  await sleep(6000); await app.close();
  // conflict row
  const db = `${ud(name)}/volt.db`; console.log(execFileSync('sqlite3', [db, '.schema conflict_log'], { encoding: 'utf8' }).slice(0, 900));
  fs.writeFileSync(`${SCRATCH}/r2-${who}.json`, JSON.stringify({ ws: ws.id, col: col.id, rq: rq.id, env: env?.id, chain: chain?.id, name }));
  process.exit(0); })();
