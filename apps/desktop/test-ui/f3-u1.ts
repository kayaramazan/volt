// Upgrade simulation step 1: fresh profile U, create workspaces + requests, seed legacy localStorage.
import { start, connect, sleep, volt, text, SCRATCH } from './f3-lib';
import fs from 'node:fs';
(async () => { await start('U', {}); await sleep(1500); const { page, browser } = await connect('U');
  const skip = page.getByText('Skip and explore'); if (await skip.count()) { await skip.first().click(); await sleep(1200); }
  const lv = (await volt(page, 'workspace:list')).v as any; let wl = [...lv.personal, ...lv.team] as any[]; console.log('ws', JSON.stringify(wl.map((w) => [w.id, w.name])));
  if (!wl.length) { const w = (await volt(page, 'workspace:create', { name: 'Personal U', localOnly: true })).v; wl = [w]; }
  const w2 = (await volt(page, 'workspace:create', { name: 'Second U' })).v; const ws1 = wl[0].id, ws2 = w2.id; const ghost = '11111111-2222-4333-8444-555555555555';
  const mk = async (ws: string, n: string, u: string) => (await volt(page, 'apiRequest:create', { workspaceId: ws, collectionId: null, name: n, method: 'GET', url: u })).v.id;
  const r1 = await mk(ws1, 'U One', 'http://127.0.0.1:9477/u1?g={{legacy_tok}}&n={{legacy_num}}'); const r2 = await mk(ws2, 'U Two', 'http://127.0.0.1:9477/u2?g={{legacy_tok}}');
  const board = (r: string, n = 2) => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, requestId: r, x: 50 + i * 300, y: 80, extracts: [] })), edges: n > 1 ? [{ id: 'e0', source: 'n0', target: 'n1' }] : [], stopOnFailure: true, failOnHttpError: true });
  const ch = (id: string, ws: string, name: string, r: string, up: number, n = 2) => ({ id, workspaceId: ws, name, createdAt: up - 1000, updatedAt: up, board: board(r, n) });
  const chains: any = { 'chain-aaa1': ch('chain-aaa1', ws1, 'Legacy Alpha', r1, 1700000000000), 'chain-bbb2': ch('chain-bbb2', ws1, 'Legacy Beta', r1, 1700000001000, 3), 'chain-ccc3': ch('chain-ccc3', ws2, 'Legacy Gamma', r2, 1700000002000), 'chain-ddd4': ch('chain-ddd4', ghost, 'Ghost board', r1, 1700000003000) };
  const payload = JSON.stringify({ state: { chains, activeChain: { [ws1]: 'chain-bbb2', [ws2]: 'chain-ccc3' } }, version: 1 });
  await page.evaluate(([p]) => { localStorage.setItem('volt:chain-boards', p as string); localStorage.removeItem('volt:chain-import.v1'); }, [payload]);
  fs.writeFileSync(`${SCRATCH}/u.json`, JSON.stringify({ ws1, ws2, ghost, r1, r2, payload }));
  await sleep(1500); await browser.close(); console.log('seeded', ws1, ws2);
})();
