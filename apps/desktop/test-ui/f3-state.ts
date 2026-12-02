import { connect, st, sleep, volt, text, topbarSync, logSince, type Who } from './f3-lib';
(async () => { const s = st(); for (const w of (process.argv[2] ?? 'ABC').split('') as Who[]) { const { page, browser } = await connect(w);
  const l = (await volt(page, 'chain:list', { workspaceId: s.ws.id })).v; const g = l[0] ? (await volt(page, 'chain:get', { id: l[0].id })).v : null;
  console.log(w, 'tb', await topbarSync(page), 'boards', l.length, g ? JSON.stringify(g.board.nodes.map((n: any) => [Math.round(n.x), Math.round(n.y)])) : '', 'conflicts', JSON.stringify(((await volt(page, 'conflict:list', { workspaceId: s.ws.id })).v ?? []).map((c: any) => c.table)));
  await browser.close(); } })();
