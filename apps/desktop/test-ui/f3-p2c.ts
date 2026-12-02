// rapid edits on A while syncing; B idle with the same board open
import { connect, st, sleep, shot, text, volt, openChain, dropRequest, seed, nodeCount, logMark, logSince } from './f3-lib';
const sd = seed(); const WS = st().ws.id;
const open = async (p: any, name: string) => { await openChain(p); await sleep(800); const hdr = (await text(p)).includes(name); if (!hdr) { await p.getByText(/^Legacy |^Chain \d/).first().evaluate((e: HTMLElement) => e.click()); await sleep(300); await p.getByText(name, { exact: true }).last().evaluate((e: HTMLElement) => e.click()); await sleep(800); } };
(async () => { const a = await connect('A'), b = await connect('B');
  await open(a.page, 'Legacy Small'); await open(b.page, 'Legacy Small'); await sleep(1000);
  const n0 = await nodeCount(a.page), nb0 = await nodeCount(b.page); console.log('nodes A/B before', n0, nb0);
  const t0 = Date.now(); for (let i = 0; i < 10; i++) { await dropRequest(a.page, sd.ids[i % 4], (i % 5) * 120 - 240, Math.floor(i / 5) * 130 - 100); await sleep(150); }
  console.log('10 edits took ms', Date.now() - t0); await sleep(1500);
  console.log('A strip mid:', (await text(a.page)).match(/Updated by a teammate[^\n]*/)?.[0] ?? 'none');
  await sleep(12000);
  const strip = async (p: any) => (await text(p)).match(/Updated by a teammate[^\n]*/)?.[0] ?? 'none';
  console.log('A strip', await strip(a.page), '| B strip', await strip(b.page)); console.log('A nodes', await nodeCount(a.page), 'B nodes', await nodeCount(b.page));
  const get = async (p: any) => { const l = (await volt(p, 'chain:list', { workspaceId: WS })).v.find((x: any) => x.name === 'Legacy Small'); return (await volt(p, 'chain:get', { id: l.id })).v.board; };
  const ga = await get(a.page), gb = await get(b.page); const key = (g: any) => JSON.stringify(g.nodes.map((n: any) => [n.id, Math.round(n.x), Math.round(n.y)]).sort());
  console.log('A board nodes', ga.nodes.length, 'B', gb.nodes.length, 'identical', key(ga) === key(gb), 'conflicts A', JSON.stringify((await volt(a.page, 'conflict:list', { workspaceId: WS })).v), 'B', JSON.stringify((await volt(b.page, 'conflict:list', { workspaceId: WS })).v));
  await shot(a.page, 'p2c-A-rapid'); await shot(b.page, 'p2c-B-rapid');
  await a.browser.close(); await b.browser.close(); })();
