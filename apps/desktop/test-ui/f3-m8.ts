import { connect, st, sleep, shot, volt, switchWs } from './f3-lib';
const cnt = (p: any) => p.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()))?.innerText.replace(/\n/g, ' '));
(async () => { const s = st(); const a = await connect('A'); const pa = a.page;
  const ca: any = (await volt(pa, 'collection:list', { workspaceId: s.ws2.id })).v[0];
  await volt(pa, 'collection:update', { id: ca.id, mocks: [...ca.mocks, { id: '22222222-2222-4222-8222-333333333333', name: 'Third', method: 'GET', pathPattern: '/third', enabled: true, status: 200, headers: [], contentType: 'text/plain', body: 't', delayMs: 0 }] });
  await switchWs(pa, 'Beta WS'); await sleep(600); console.log('beta count', await cnt(pa), JSON.stringify((await volt(pa, 'mock:status', {})).v)); await shot(pa, 'm8-count-beta');
  await switchWs(pa, 'Acme WS'); await sleep(600); console.log('acme count', await cnt(pa), JSON.stringify((await volt(pa, 'mock:status', {})).v)); await shot(pa, 'm8-count-acme');
  await a.browser.close(); })();
