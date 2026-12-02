// delete on A -> gone on B and stays gone; running state local; settings modal
import { connect, st, sleep, shot, clickText, volt, text } from './f3-lib';
import { openMocks, dlgText, get } from './f3-mlib';
const mocksOf = async (p: any) => { const s = st(); const l: any[] = (await volt(p, 'collection:list', { workspaceId: s.ws.id })).v; return (l.find((c) => c.name === 'Col').mocks ?? []).map((m: any) => `${m.name}|${m.pathPattern}|en=${m.enabled}`); };
(async () => { const a = await connect('A'), b = await connect('B'); const pa = a.page, pb = b.page;
  await pa.evaluate(() => { window.confirm = () => true; });
  await openMocks(pa);
  await pa.locator('[role=dialog] button[aria-label="Delete mock"]').first().evaluate((e: HTMLElement) => e.click()); await sleep(600); // selected = Hello A
  console.log('A after delete', await mocksOf(pa)); await pa.keyboard.press('Escape'); await sleep(8000);
  console.log('B after delete', await mocksOf(pb));
  // trigger another sync cycle by editing something else on A, ensure deleted stays gone
  const s = st(); await volt(pa, 'apiRequest:create', { workspaceId: s.ws.id, collectionId: (await volt(pa, 'collection:list', { workspaceId: s.ws.id })).v.find((c: any) => c.name === 'Col').id, name: 'Req Extra', method: 'GET', url: 'http://127.0.0.1:9477/x' }); await sleep(8000);
  console.log('A later', await mocksOf(pa), 'B later', await mocksOf(pb));
  await a.browser.close(); await b.browser.close(); })();
