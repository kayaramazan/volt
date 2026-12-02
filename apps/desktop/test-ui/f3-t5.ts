// Concurrent edits: A and B edit the same board offline, A syncs first; B is the loser with the board open.
import { connect, st, sleep, shot, volt, logMark, logSince, openChain, topbarSync, dragNode, text, setOffline, clickText, nodeCount } from './f3-lib';
(async () => { const s = st(); const a = await connect('A'), b = await connect('B');
  await openChain(a.page); await openChain(b.page); await sleep(500);
  setOffline('A', true); setOffline('B', true); await sleep(6000);
  console.log('tb A', await topbarSync(a.page), '| B', await topbarSync(b.page));
  await dragNode(a.page, 220, 0, 600, 0); await dragNode(b.page, 0, 200, 600, 0); await sleep(1500);
  const pos = async (p: any) => { const l = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v[0]; const g = (await volt(p, 'chain:get', { id: l.id })).v; return JSON.stringify(g.board.nodes.map((n: any) => [Math.round(n.x), Math.round(n.y)])); };
  console.log('A pos', await pos(a.page), 'B pos', await pos(b.page), 'tb B', await topbarSync(b.page));
  setOffline('A', false); await sleep(12000); console.log('A online tb', await topbarSync(a.page));
  const mb = logMark('B'); setOffline('B', false); await sleep(14000);
  console.log('B after sync pos', await pos(b.page), 'A', await pos(a.page));
  console.log('B ipc', JSON.stringify(logSince('B', mb, /^(chain|conflict)/).map((l) => l.ch)));
  const t = await text(b.page); console.log('B text conflict lines:', t.match(/[^\n]*(overwritten|Chain '|Updated by|Conflicts)[^\n]*/g));
  await shot(b.page, 't5-B-banner-and-strip-light');
  await a.browser.close(); await b.browser.close(); })();
