import { connect, st, sleep, shot, text, volt, openChain, seed } from './f3-lib';
import { selectBoard } from './f3-mlib';
const sd = seed(); const WS = st().ws.id;
const probe = async (p: any, who: string) => { await openChain(p); await sleep(500); await selectBoard(p, 'Cred'); await sleep(600);
  await p.evaluate(() => (document.querySelector('.react-flow__node') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }))); await sleep(600);
  await p.evaluate(() => { const t = [...document.querySelectorAll('button,[role=tab]')].find((b: any) => /^Headers/.test(b.innerText.trim())) as HTMLElement | undefined; t?.click(); }); await sleep(500);
  const warn = await p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e: any) => e.innerText.trim()).filter((t: string) => /secret|credential|token|teammate/i.test(t) && !/Updated by/.test(t)));
  console.log(who, 'headers tab present', await p.evaluate(() => [...document.querySelectorAll('button,[role=tab]')].some((b: any) => /^Headers/.test(b.innerText.trim()))), 'warning:', JSON.stringify(warn)); await shot(p, `p2j-${who}`); };
(async () => { const a = await connect('A'), c = await connect('C');
  if (!(await volt(a.page, 'chain:list', { workspaceId: WS })).v.some((x: any) => x.name === 'Cred')) { await volt(a.page, 'chain:create', { workspaceId: WS, name: 'Cred', board: { nodes: [{ id: 'n1', requestId: sd.ids[0], x: 0, y: 0, extracts: [], overrides: { headers: [{ id: 'h1', key: 'Authorization', value: 'Bearer realsecrettoken123', enabled: true }] } }], edges: [], stopOnFailure: true, failOnHttpError: true } }); await sleep(10000); await a.page.reload(); await c.page.reload(); await sleep(3000); for (const x of [a, c]) await x.page.evaluate('window.__name=(f)=>f'); }
  await probe(a.page, 'A-editor'); await probe(c.page, 'C-viewer');
  await a.browser.close(); await c.browser.close(); })();
