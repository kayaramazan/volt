import { connect, st, sleep, shot, text, volt, clickText, switchWs, topbarSync } from './f3-lib';
import { dlgText, get, openSettings } from './f3-mlib';
const P = 3777;
const status = async (p: any) => JSON.stringify((await volt(p, 'mock:status', {})).v);
(async () => { const s = st(); const a = await connect('A'), b = await connect('B'); const pa = a.page, pb = b.page;
  await pa.keyboard.press('Escape'); await openSettings(pa);
  await pa.locator('[role=dialog] input').first().fill(String(P)); await clickText(pa, /^\s*Start\s*$/, '[role=dialog] button'); await sleep(1200);
  await shot(pa, 'm7-A-started'); console.log('A dialog', (await dlgText(pa)).replace(/\n+/g, ' / ').slice(0, 200)); await pa.keyboard.press('Escape'); await sleep(300);
  console.log('A status', await status(pa), '| B status', await status(pb));
  console.log('A topbar:', await pa.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()))?.innerText.replace(/\n/g, ' ')), '| B:', await pb.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()))?.innerText.replace(/\n/g, ' ')));
  console.log('ws1 /hello', JSON.stringify(await get(P, '/hello')), '/only1', JSON.stringify(await get(P, '/only1')), '/onlybeta', JSON.stringify(await get(P, '/onlybeta')));
  await switchWs(pa, 'Beta WS'); await sleep(800); await shot(pa, 'm7-A-beta-ws');
  console.log('after switch: status', await status(pa));
  console.log('beta /hello', JSON.stringify(await get(P, '/hello')), '/only1', JSON.stringify(await get(P, '/only1')), '/onlybeta', JSON.stringify(await get(P, '/onlybeta')));
  console.log('A topbar:', await pa.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()))?.innerText.replace(/\n/g, ' ')));
  // B edits body in Beta WS (via IPC same path as UI), A must serve it on the next request after pull
  const cols: any[] = (await volt(pb, 'collection:list', { workspaceId: s.ws2.id })).v; const c = cols[0];
  const t0 = Date.now(); await volt(pb, 'collection:update', { id: c.id, mocks: c.mocks.map((m: any) => m.pathPattern === '/hello' ? { ...m, body: 'BETA-edited-by-B' } : m) });
  let got = ''; for (let i = 0; i < 40; i++) { const r = await get(P, '/hello'); got = r.b; if (r.b === 'BETA-edited-by-B') break; await sleep(500); }
  console.log('pull-arrived edit served after ms', Date.now() - t0, got);
  // local edit on A in beta ws: immediate
  const ca: any = (await volt(pa, 'collection:list', { workspaceId: s.ws2.id })).v[0];
  await volt(pa, 'collection:update', { id: ca.id, mocks: ca.mocks.map((m: any) => m.pathPattern === '/hello' ? { ...m, body: 'BETA-local-edit', status: 201 } : m) });
  console.log('local edit next request', JSON.stringify(await get(P, '/hello')));
  await switchWs(pa, 'Acme WS'); await sleep(500); console.log('back ws1 /hello', JSON.stringify(await get(P, '/hello')), await status(pa));
  await a.browser.close(); await b.browser.close(); })();
