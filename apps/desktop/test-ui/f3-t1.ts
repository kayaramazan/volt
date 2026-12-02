// Empty workspace: panel open, pan, zoom create nothing; first edit creates one board on B.
import { connect, st, sleep, shot, text, volt, logMark, logSince, openChain, topbarSync, dropRequest, pan, zoomWheel, seed, nodeCount } from './f3-lib';
(async () => { const s = st(), sd = seed(); const a = await connect('A'), b = await connect('B');
  const list = async (p: any) => (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v;
  console.log('A list before', JSON.stringify(await list(a.page)), 'B', JSON.stringify(await list(b.page)));
  const m = logMark('A'); await openChain(a.page); await sleep(1000);
  await pan(a.page, 120, 60); await zoomWheel(a.page, -400); await pan(a.page, -50, 40); await sleep(1500);
  console.log('A tb', await topbarSync(a.page)); const t = await text(a.page); console.log('Syncing…?', /Syncing…/.test(t), 'pending?', /pending/.test(t), 'Chain 1?', /Chain 1/.test(t));
  console.log('chain IPC on A after open/pan/zoom:', JSON.stringify(logSince('A', m).map((l) => l.ch)));
  await shot(a.page, 't1-A-empty-panel');
  await sleep(8000); console.log('list A', JSON.stringify(await list(a.page)), 'list B', JSON.stringify(await list(b.page)));
  // B opens panel too: still nothing
  await openChain(b.page); await sleep(1500); console.log('B list after open', JSON.stringify(await list(b.page)), 'A list', JSON.stringify(await list(a.page)));
  await shot(b.page, 't1-B-empty-panel');
  // first real edit on A
  const m2 = logMark('A'); await dropRequest(a.page, sd.ids[0]); await sleep(1500);
  console.log('nodes A', await nodeCount(a.page), 'saves', JSON.stringify(logSince('A', m2).map((l) => l.ch + ' ' + (l.a ?? '').slice(0, 80))));
  await sleep(9000); console.log('B list after A edit', JSON.stringify(await list(b.page)), 'A tb', await topbarSync(a.page));
  await shot(a.page, 't1-A-after-drop'); await shot(b.page, 't1-B-after-arrive');
  console.log('B nodes', await nodeCount(b.page), 'B text', (await text(b.page)).match(/Chain[^\n]*/g)?.slice(0, 4));
  await a.browser.close(); await b.browser.close(); })();
