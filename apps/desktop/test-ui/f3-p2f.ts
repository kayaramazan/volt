// run continuing while board overwritten; second strip replaces first; stale race attempt
import { connect, st, sleep, shot, text, volt, openChain, dropRequest, seed, nodeCount, setOffline } from './f3-lib';
import { selectBoard } from './f3-mlib';
const sd = seed(); const WS = st().ws.id;
const strips = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e: any) => e.innerText.trim().replace(/\n/g, ' / ')).filter((t: string) => /Updated by a teammate/.test(t)));
const cycle = async (a: any, b: any, label: string) => { setOffline('A', true); await sleep(400); await dropRequest(a.page, sd.ids[3], -150, -120); await sleep(1500);
  await dropRequest(b.page, sd.ids[0], 150, 120); await sleep(9000); setOffline('A', false); for (let i = 0; i < 15; i++) { await sleep(3000); if ((await strips(a.page)).length) break; } console.log(label, 'A strips', JSON.stringify(await strips(a.page))); };
(async () => { const a = await connect('A'), b = await connect('B');
  await a.page.evaluate(() => { for (const x of [...document.querySelectorAll('[role=status] button')]) (x as HTMLElement).click(); });
  await openChain(a.page); await sleep(500); await selectBoard(a.page, 'T1'); await openChain(b.page); await sleep(500); await selectBoard(b.page, 'T1'); await sleep(500);
  // run on A (slow node = 15 s), then cause overwrite during the run
  await a.page.evaluate(() => { const bt = [...document.querySelectorAll('button')].find((x: any) => /Run chain/.test(x.innerText)) as HTMLElement; bt.click(); }); await sleep(700);
  console.log('T1 run started; text has Stop button:', await a.page.evaluate(() => [...document.querySelectorAll('button')].some((x: any) => x.innerText.trim() === 'Stop')));
  const t0 = Date.now(); await cycle(a, b, 'cycle1 (during run)');
  console.log('elapsed', Math.round((Date.now() - t0) / 1000), 's; run still going?', await a.page.evaluate(() => [...document.querySelectorAll('button')].some((x: any) => x.innerText.trim() === 'Stop')), 'nodes now', await nodeCount(a.page)); await shot(a.page, 'p2f-A-run-and-strip');
  for (let i = 0; i < 12; i++) { await sleep(3000); if (!(await a.page.evaluate(() => [...document.querySelectorAll('button')].some((x: any) => x.innerText.trim() === 'Stop')))) break; }
  console.log('run finished; result text', (await text(a.page)).match(/\b(200|500|Failed|Passed|Cancelled|Stopped)\b/g)?.slice(0, 4), '| strips', JSON.stringify(await strips(a.page)));
  // second event while the first strip is up
  await cycle(a, b, 'cycle2'); console.log('strip count after 2nd', (await strips(a.page)).length); await shot(a.page, 'p2f-A-second-strip');
  // stale race: A spams edits while B pushes
  const sp = (async () => { for (let i = 0; i < 25; i++) { await dropRequest(a.page, sd.ids[i % 4], (i % 7) * 60 - 180, 200 + (i % 3) * 20); await sleep(50); } })();
  for (let i = 0; i < 4; i++) { await dropRequest(b.page, sd.ids[i % 4], 300 + i * 20, -200); await sleep(600); }
  await sp; await sleep(8000); console.log('after race strips', JSON.stringify(await strips(a.page)), 'toasts', await a.page.evaluate(() => [...document.querySelectorAll('li[data-state=open]')].map((e: any) => e.innerText)));
  await a.browser.close(); await b.browser.close(); })();
