import { connect, st, seed, sleep, shot, text, volt, logMark, logSince, openChain, clickText, dropRequest, setTheme } from './f3-lib';
(async () => { const s = st(), sd = seed(); const a = await connect('A'); const p = a.page;
  const big = { nodes: Array.from({ length: 299 }, (_, i) => ({ id: `n${i}`, requestId: sd.ids[0], x: (i % 20) * 40, y: Math.floor(i / 20) * 40, extracts: [] })), edges: [], stopOnFailure: true, failOnHttpError: true };
  console.log('big create', JSON.stringify((await volt(p, 'chain:create', { workspaceId: s.ws.id, id: crypto.randomUUID(), name: 'Big', board: big })).ok));
  let n = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.length;
  while (n < 200) { const r = await volt(p, 'chain:create', { workspaceId: s.ws.id, id: crypto.randomUUID(), name: `Fill ${n}`, board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } }); if (!r.ok) { console.log('fill stop', r.err); break; } n++; }
  console.log('boards', (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.length, 'extra create beyond 200 via IPC:', JSON.stringify(await volt(p, 'chain:create', { workspaceId: s.ws.id, id: crypto.randomUUID(), name: 'Over', board: { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true } })).slice(0, 160));
  await p.reload(); await p.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0); await sleep(2000); await p.evaluate('window.__name = (f) => f'); await openChain(p); await sleep(600);
  await p.locator('button[aria-haspopup="dialog"]').first().evaluate((e: any) => e.click()); await sleep(500);
  const li = await p.locator('[role=dialog] li').count(); console.log('rows rendered', li, 'Show more?', await p.getByText('Show more').count()); await shot(p, 't8-switcher-200-light');
  const m = logMark('A'); await p.locator('[role=dialog] input').first().fill('Fill 15'); await sleep(500); console.log('search rows', await p.locator('[role=dialog] li').count(), 'IPC on typing', JSON.stringify(logSince('A', m, /./).map((l) => l.ch))); await p.locator('[role=dialog] input').first().fill('');
  await p.locator('[role=dialog] button').filter({ hasText: /New chain/ }).first().evaluate((e: any) => e.click()); await sleep(800); console.log('toast:', (await text(p)).match(/[^\n]*maximum[^\n]*/g)); await shot(p, 't8-toast-200-light');
  await setTheme(p, 'dark'); await openChain(p); await p.locator('button[aria-haspopup="dialog"]').first().evaluate((e: any) => e.click()); await sleep(400); await p.locator('[role=dialog] button').filter({ hasText: /New chain/ }).first().evaluate((e: any) => e.click()); await sleep(600); await shot(p, 't8-toast-200-dark');
  await a.browser.close(); })();
