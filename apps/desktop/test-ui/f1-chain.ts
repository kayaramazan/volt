// F1-02 chain board on B (seeds a 2-node chain into localStorage). tsx test-ui/f1-chain.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep, state } from './f1-lib';
(async () => { const st = state(); const theme = (process.argv[2] ?? 'light') as any; const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  const chain = { id: 'c1', workspaceId: st.ws.id, name: 'Viewer chain', createdAt: 1, updatedAt: 1, board: { nodes: [{ id: 'n1', requestId: st.seed.reqs[2], x: 40, y: 80, extracts: [] }, { id: 'n2', requestId: st.seed.reqs[1], x: 420, y: 80, extracts: [] }], edges: [{ id: 'e1', source: 'n1', target: 'n2' }], stopOnFailure: true, failOnHttpError: true } };
  await page.evaluate(([c, ws]: any) => localStorage.setItem('volt:chain-boards', JSON.stringify({ state: { chains: { c1: c }, activeChain: { [ws]: 'c1' } }, version: 1 })), [chain, st.ws.id]);
  await setTheme(page, theme); await page.evaluate('window.__name = (f) => f');
  if (!(await page.locator('button').filter({ hasText: /^Run chain/ }).count())) { await realClick(page, page.locator('button[title="Request chain board"]')); await sleep(1200); }
  const shot = async (n: string) => { const p = shotDir('f1-02') + `/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  await shot('chain-open');
  console.log('buttons:', await page.evaluate(() => [...document.querySelectorAll('button')].map((b: any) => (b.innerText || b.title || b.getAttribute('aria-label') || '').trim().split('\n')[0] + (b.disabled ? '(DIS)' : '')).filter((s) => /chain|tidy|clear|run|stop|rename|fail|zoom|fit|back/i.test(s)).join(' ; ')));
  // run
  await realClick(page, page.locator('button').filter({ hasText: /^Run chain/ })); await sleep(3500); await shot('chain-ran');
  console.log('run text:', (await page.evaluate(() => document.body.innerText)).match(/(passed|failed|skipped|Succeeded|\d+ of \d+)[^\n]*/gi));
  // drag node attempt
  const before = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n: any) => n.style.transform));
  await page.evaluate(() => { const n = document.querySelector('.react-flow__node') as HTMLElement; const r = n.getBoundingClientRect(); const fire = (t: string, x: number, y: number, tgt: any) => tgt.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: x, clientY: y, view: window })); fire('mousedown', r.x + 20, r.y + 20, n); fire('mousemove', r.x + 120, r.y + 70, document); fire('mouseup', r.x + 120, r.y + 70, document); });
  await sleep(500);
  console.log('node transforms unchanged after drag:', JSON.stringify(before) === JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n: any) => n.style.transform))));
  await page.keyboard.press('Delete'); await sleep(300); console.log('nodes after Delete:', await page.locator('.react-flow__node').count());
  await shot('chain-after-edit-attempts');
  await browser.close(); })();
