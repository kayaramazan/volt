import { connect, st, sleep, volt } from './f3-lib';
(async () => { const s = st(); const a = await connect('A'), b = await connect('B');
  for (const x of [a, b]) console.log(JSON.stringify((await volt(x.page, 'workspace:list', {})).v).slice(0, 700));
  const mk = (id: string, name: string, path: string, body: string) => ({ id, name, method: 'GET', pathPattern: path, enabled: true, status: 200, headers: [], contentType: 'text/plain', body, delayMs: 0 });
  const cols1: any[] = (await volt(a.page, 'collection:list', { workspaceId: s.ws.id })).v; const c1 = cols1.find((c) => c.name === 'Col');
  console.log(JSON.stringify(await volt(a.page, 'collection:update', { id: c1.id, mocks: [mk('11111111-1111-4111-8111-111111111111', 'Hello', '/hello', 'WS1-hello'), mk('11111111-1111-4111-8111-222222222222', 'Only1', '/only1', 'only-ws1'), ...c1.mocks] })).ok);
  const c2: any = (await volt(a.page, 'collection:create', { workspaceId: s.ws2.id, name: 'BetaCol', parentId: null })).v;
  console.log(JSON.stringify(await volt(a.page, 'collection:update', { id: c2.id, mocks: [mk('22222222-2222-4222-8222-111111111111', 'Hello', '/hello', 'BETA-hello'), mk('22222222-2222-4222-8222-222222222222', 'OnlyBeta', '/onlybeta', 'only-beta')] })).ok);
  await sleep(9000);
  for (const x of [a, b]) { const l: any[] = (await volt(x.page, 'collection:list', { workspaceId: s.ws2.id })).v; console.log('ws2 cols', l.map((c) => c.name + ':' + (c.mocks ?? []).length)); }
  await a.browser.close(); await b.browser.close(); })();
