import { connect, st, volt, sleep } from './f3-lib';
(async () => { const s = st(); const { page, browser } = await connect('A');
  const col: any = (await volt(page, 'collection:create', { workspaceId: s.ws.id, name: 'Col', parentId: null })).v; console.log('col', col?.id ?? col);
  const mk = async (name: string, path: string) => { const r: any = (await volt(page, 'apiRequest:create', { workspaceId: s.ws.id, collectionId: col.id, name, method: 'GET', url: `http://127.0.0.1:9477${path}` })); return r.v?.id ?? r; };
  const ids = [await mk('Req One', '/one'), await mk('Req Two', '/two'), await mk('Req Slow', '/slow'), await mk('Req Fail', '/fail')];
  console.log(ids); (await import('node:fs')).writeFileSync(`${process.env.F2_SCRATCH}/seed.json`, JSON.stringify({ col: col.id, ids }));
  await browser.close(); })();
