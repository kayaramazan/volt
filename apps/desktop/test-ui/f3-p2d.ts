// 9 boards, run in progress on T1, unsaved edit on T2: the board being opened must always show
import { connect, st, sleep, shot, text, volt, openChain, dropRequest, seed, nodeCount } from './f3-lib';
import { selectBoard, boardHeader } from './f3-mlib';
const sd = seed(); const WS = st().ws.id;
(async () => { const a = await connect('A'); const p = a.page;
  const mk = (slow: boolean) => ({ nodes: [{ id: 'n1', requestId: slow ? sd.ids[2] : sd.ids[0], x: 0, y: 0, extracts: [] }], edges: [], stopOnFailure: true, failOnHttpError: true });
  const have = (await volt(p, 'chain:list', { workspaceId: WS })).v.map((b: any) => b.name);
  for (let i = 1; i <= 9; i++) if (!have.includes(`T${i}`)) await volt(p, 'chain:create', { workspaceId: WS, name: `T${i}`, board: mk(i === 1) });
  await p.reload(); await sleep(2500); await p.evaluate('window.__name=(f)=>f'); await openChain(p); await sleep(800);
  console.log('select T1', await selectBoard(p, 'T1'), await boardHeader(p));
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => /Run chain/.test(x.innerText)) as HTMLElement; b.click(); }); await sleep(800);
  console.log('T1 running:', /Running|Stop/.test(await text(p)));
  const res: string[] = [];
  for (let i = 2; i <= 9; i++) {
    const ok = await selectBoard(p, `T${i}`); if (i === 2) { await dropRequest(p, sd.ids[1]); await selectBoard(p, 'T3'); await selectBoard(p, `T${i}`); await sleep(300); }
    const h = await boardHeader(p); const n = await nodeCount(p); const t = await text(p);
    res.push(`T${i}: sel=${ok} header="${h}" nodes=${n} loading=${/Loading chain…/.test(t)} err=${/Couldn.t open/.test(t)}`);
    if (i === 3) { await dropRequest(p, sd.ids[1]); }  // unsaved edit then immediately move on
  }
  console.log(res.join('\n')); await shot(p, 'p2d-after-9');
  // second round: reopen evicted board T2 (edit kept?) and T3, T1 (run)
  for (const n of ['T2', 'T3', 'T1']) { await selectBoard(p, n); await sleep(500); const t = await text(p); console.log(n, 'header', await boardHeader(p), 'nodes', await nodeCount(p), 'loading', /Loading chain…/.test(t), 'running/stop', /Stop/.test(t), 'results', t.match(/\b(OK|200|Failed|Not run yet)\b/g)?.slice(0, 3)); }
  await sleep(16000); await selectBoard(p, 'T1'); await sleep(500); console.log('T1 after 16s', (await text(p)).match(/\b(200|Passed|Failed|Not run yet|Running)\b/g)?.slice(0, 4)); await shot(p, 'p2d-T1-finished');
  await a.browser.close(); })();
