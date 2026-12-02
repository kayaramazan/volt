// Cache: 9th board evicts oldest; reopening restores pan/zoom; running board not evicted.
import { connect, st, seed, sleep, shot, text, volt, logMark, logSince, openChain, pan, zoomWheel, click, clickText } from './f3-lib';
(async () => { const s = st(), sd = seed(); const a = await connect('A'); const p = a.page;
  const mkBoard = (i: number) => ({ nodes: [{ id: `n${i}`, requestId: sd.ids[i % 2], x: 100 + i * 10, y: 100, extracts: [] }], edges: [], stopOnFailure: true, failOnHttpError: true });
  const existing = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.length;
  for (let i = 1; i <= 10; i++) { const r = await volt(p, 'chain:create', { workspaceId: s.ws.id, id: crypto.randomUUID(), name: `Board ${i}`, board: mkBoard(i) }); if (!r.ok) console.log('create fail', r.err); }
  await sleep(500); await p.reload(); await p.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0); await sleep(1500); await p.evaluate('window.__name = (f) => f');
  await openChain(p); await sleep(800);
  const names = async () => p.locator('button[aria-haspopup="dialog"]').first().innerText();
  const open = async (n: string) => { await p.locator('button[aria-haspopup="dialog"]').first().evaluate((e: any) => e.click()); await sleep(400); await p.locator('[role=dialog] li').filter({ has: p.locator('span.block', { hasText: new RegExp('^' + n + '$') }) }).locator('button').first().evaluate((e: any) => e.click()); await sleep(700); if (await p.locator('[role=dialog]').count()) { await p.keyboard.press('Escape'); await sleep(200); } };
  console.log('start board', (await names()).trim(), 'total boards', existing + 10);
  // give the first board a distinctive viewport
  await zoomWheel(p, -500); await pan(p, 90, 70); await sleep(900);
  const first = (await names()).trim(); const vp0 = JSON.stringify((await volt(p, 'chain:get', { id: (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.find((x: any) => x.name === first).id })).v.viewport);
  console.log('first', first, 'viewport', vp0);
  const gets: string[] = [];
  for (let i = 1; i <= 9; i++) { const m = logMark('A'); await open(`Board ${i}`); const g = logSince('A', m, /^chain:get$/).length; gets.push(`B${i}:${g}`); if (i === 4) await shot(p, 't4-switcher'); }
  console.log('chain:get per first-open', gets.join(' '));
  const m = logMark('A'); await open(first); await sleep(500); console.log('reopen first -> chain:get calls', logSince('A', m, /^chain:get$/).length);
  const t = await text(p); console.log('loading text seen?', /Loading chain…/.test(t), 'error box?', /Couldn't open this chain/.test(t), 'pending/Syncing?', /pending|Syncing/.test(t));
  const vp1 = JSON.stringify((await volt(p, 'chain:get', { id: (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.find((x: any) => x.name === first).id })).v.viewport);
  const live = await p.evaluate(() => (document.querySelector('.react-flow__viewport') as HTMLElement)?.style.transform);
  console.log('viewport persisted', vp1, 'live transform', live);
  await shot(p, 't4-reopened-first');
  // re-open Board 9 (recent): should be cached => no get
  const m2 = logMark('A'); await open('Board 9'); console.log('reopen Board 9 gets', logSince('A', m2, /^chain:get$/).length);
  await a.browser.close(); })();
