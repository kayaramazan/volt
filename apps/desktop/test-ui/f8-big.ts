import './f8-env';
import fs from 'node:fs';
import { asUser, shot, sleep, text, volt, sql, st, api, SCRATCH, setTheme, closeAll } from './f8-lib';
(async () => { let s = st();
  if (!s.LIM) { const email = `lim-${Date.now()}@example.com`; await api('POST', '/auth/register', undefined, { email, name: 'User LIM', password: s.pw }); const l = await api('POST', '/auth/login', undefined, { email, password: s.pw }); s.LIM = { email, id: l.body.user.id, token: l.body.sessionId }; fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify(s, null, 1)); }
  const { page: p } = await asUser('LIM'); await p.evaluate('window.__name=(f)=>f'); await sleep(2500);
  const ws: any = (await volt(p, 'workspace:create', { name: 'Big' })).v; console.log('ws', ws.id);
  const col: any = (await volt(p, 'collection:create', { workspaceId: ws.id, name: 'Bulk', parentId: null })).v;
  await p.evaluate(() => { const w = window as any; w.__gaps = { max: 0 }; w.__lt = { max: 0, n: 0 }; let last = performance.now(); const tick = (t: number) => { w.__gaps.max = Math.max(w.__gaps.max, t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { w.__lt.max = Math.max(w.__lt.max, e.duration); w.__lt.n++; } }).observe({ entryTypes: ['longtask'] }); } catch {} });
  const t0 = Date.now();
  await p.evaluate(async ([wid, cid]) => { for (let i = 0; i < 5000; i++) await (window as any).volt['apiRequest:create']({ workspaceId: wid, collectionId: cid, name: 'r' + i, method: 'GET', url: 'http://127.0.0.1:1/r' + i }); }, [ws.id, col.id] as const);
  console.log('seeded 5000 in ms', Date.now() - t0); await p.evaluate(() => { (window as any).__gaps.max = 0; (window as any).__lt = { max: 0, n: 0 }; });
  const t1 = Date.now(); let last = '';
  for (let i = 0; i < 60; i++) { await sleep(3000); const pl: any = (await volt(p, 'sync:status')).v; const ref = pl?.plan?.refused?.find((r: any) => r.workspaceId === ws.id); const cnt = sql(`select count(*) from api_requests where workspace_id='${ws.id}'`); const line = `t+${Math.round((Date.now() - t1) / 1000)}s refused=${ref?.count ?? 0} server=${cnt} pending=${pl?.pendingChanges} state=${pl?.state}`; if (line !== last) console.log(line); last = line; if (ref?.count === 4500 && pl?.pendingChanges === 0) break; }
  console.log('frame gap max ms', await p.evaluate(() => Math.round((window as any).__gaps.max)), 'longtask max/n', await p.evaluate(() => JSON.stringify((window as any).__lt)));
  console.log('strips:', await p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e: any) => e.innerText)));
  console.log('pill:', await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Synced|Syncing|Offline|Sync error|Conflict|\d+ pending)/.test((x as HTMLElement).innerText.trim())) as HTMLElement; return [b?.innerText, b?.title]; }));
  console.log('local count', ((await volt(p, 'apiRequest:list', { workspaceId: ws.id })).v as any[]).length);
  await shot(p, 'r2-big-light'); await setTheme(p, 'dark'); await sleep(1500); await shot(p, 'r2-big-dark');
  process.exit(0); })();
