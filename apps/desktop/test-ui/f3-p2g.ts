import { connect, st, sleep, shot, text, volt, openChain, dropRequest, seed, nodeCount, setOffline } from './f3-lib';
import { selectBoard } from './f3-mlib';
const WS = st().ws.id;
const sd = seed();
const strips = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e: any) => e.innerText.trim().replace(/\n/g, ' / ')).filter((t: string) => /Updated by a teammate/.test(t)));
const running = (p: any) => p.evaluate(() => [...document.querySelectorAll('button')].some((x: any) => x.innerText.trim() === 'Stop'));
(async () => { const a = await connect('A'), b = await connect('B');
  if (!(await volt(a.page, 'chain:list', { workspaceId: WS })).v.some((x: any) => x.name === 'T10')) { await volt(a.page, 'chain:create', { workspaceId: WS, name: 'T10', board: { nodes: [{ id: 'n1', requestId: sd.ids[2], x: 0, y: 0, extracts: [] }], edges: [], stopOnFailure: true, failOnHttpError: true } }); await sleep(9000); await a.page.reload(); await b.page.reload(); await sleep(3000); for (const x of [a, b]) await x.page.evaluate('window.__name=(f)=>f'); }
  await a.page.evaluate(() => { for (const x of [...document.querySelectorAll('[role=status] button')]) (x as HTMLElement).click(); }); await sleep(300);
  await openChain(a.page); await sleep(400); await selectBoard(a.page, 'T10'); await openChain(b.page); await sleep(400); await selectBoard(b.page, 'T10'); await sleep(600);
  setOffline('A', true); await sleep(400); await dropRequest(a.page, sd.ids[1], -150, -120); await sleep(1200); await dropRequest(b.page, sd.ids[0], 150, 120); await sleep(9000);
  console.log('strips before', JSON.stringify(await strips(a.page)));
  await a.page.evaluate(() => { const bt = [...document.querySelectorAll('button')].find((x: any) => /Run chain/.test(x.innerText)) as HTMLElement; bt.click(); }); await sleep(600);
  const t0 = Date.now(); setOffline('A', false); let seen = 0; for (let i = 0; i < 40; i++) { await sleep(500); if ((await strips(a.page)).length) { seen = Date.now() - t0; break; } }
  console.log('strip appeared after ms', seen, 'run still going at that moment', await running(a.page), 'strips', JSON.stringify(await strips(a.page))); await shot(a.page, 'p2g-run-during-overwrite');
  for (let i = 0; i < 40; i++) { await sleep(500); if (!(await running(a.page))) break; } console.log('run ended after ms', Date.now() - t0, 'strips', JSON.stringify(await strips(a.page)), 'results', (await text(a.page)).match(/\b(200|Failed|Cancelled)\b/g)); await shot(a.page, 'p2g-run-ended');
  await a.browser.close(); await b.browser.close(); })();
