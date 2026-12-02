// Saving: drag 2s => one chain:save after drop; pan/zoom => none; positions sync, viewport doesn't.
import { connect, st, sleep, shot, volt, logMark, logSince, openChain, topbarSync, dropRequest, pan, zoomWheel, seed, dragNode, text } from './f3-lib';
(async () => { const s = st(), sd = seed(); const a = await connect('A'), b = await connect('B');
  await openChain(a.page); await openChain(b.page);
  await dropRequest(a.page, sd.ids[1], 300, 100); await sleep(1500);
  const get = async (p: any) => { const l = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v[0]; return (await volt(p, 'chain:get', { id: l.id })).v; };
  const m = logMark('A'); const t0 = Date.now();
  const drag = dragNode(a.page, 150, 90, 2000); await sleep(1900); const during = logSince('A', m, /^chain:(save|create)/).length; await drag; const tDrop = Date.now();
  await sleep(1500); const after = logSince('A', m, /^chain:(save|create)/);
  console.log('saves during drag', during, 'after drop', after.length, 'delay ms', after[0] ? after[0].t - tDrop : null);
  console.log('A tb', await topbarSync(a.page), 'text has pending/Syncing:', /pending|Syncing/.test(await text(a.page)));
  await shot(a.page, 't2-A-after-drag');
  await sleep(9000);
  const ga = await get(a.page), gb = await get(b.page);
  console.log('A positions', JSON.stringify(ga.board.nodes.map((n: any) => [Math.round(n.x), Math.round(n.y)])), 'B', JSON.stringify(gb.board.nodes.map((n: any) => [Math.round(n.x), Math.round(n.y)])));
  console.log('viewport A', JSON.stringify(ga.viewport), 'B', JSON.stringify(gb.viewport));
  // pan / zoom only
  const m2 = logMark('A'), m2b = logMark('B'); await pan(a.page, 80, 40); await zoomWheel(a.page, 300); await pan(a.page, -30, 20); await sleep(1500);
  console.log('pan/zoom: A chain saves', JSON.stringify(logSince('A', m2).map((l) => l.ch)), 'A tb', await topbarSync(a.page));
  await sleep(8000); console.log('B ipc during A pan/zoom', JSON.stringify(logSince('B', m2b, /^chain:(save|create|get)/).map((l) => l.ch)));
  console.log('viewport after A', JSON.stringify((await get(a.page)).viewport), 'B', JSON.stringify((await get(b.page)).viewport));
  await shot(b.page, 't2-B-positions');
  await a.browser.close(); await b.browser.close(); })();
