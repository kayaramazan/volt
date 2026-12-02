import { launch } from './launcher';
import { SCRATCH, sleep, st, env, volt, shot, text, connect, openChain, topbarSync, nodeCount, dragNode } from './f3-lib';
const s = st(), e = env(); const WS = s.ws.id;
(async () => { const app = await launch({ userDataDir: `${SCRATCH}/ud-L`, port: 9468, env: { VOLT_API_URL: e.plain } }); const p = app.page; await p.evaluate('window.__name=(f)=>f'); await sleep(8000);
  const a = await connect('A');
  console.log('A boards', JSON.stringify((await volt(a.page, 'chain:list', { workspaceId: WS })).v.map((b: any) => b.name)), 'L sync', JSON.stringify((await volt(p, 'sync:status', {})).v), 'topbar', await topbarSync(p));
  await openChain(p); await sleep(800); console.log('panel text:', (await text(p)).replace(/\n/g, ' | ').slice(0, 400)); await shot(p, 'leg-panel-default');
  // open the Big400 board through the switcher
  const list = (await volt(p, 'chain:list', { workspaceId: WS })).v; const big = list.find((b: any) => /Big400/.test(b.name));
  console.log('switcher buttons', await p.evaluate(() => [...document.querySelectorAll('button')].map((b: any) => b.innerText.trim()).filter(Boolean).slice(0, 25)));
  await p.getByText(/Legacy (Small|NoFlags|Big400)/).first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(600);
  console.log('after click:', (await text(p)).replace(/\n/g, ' | ').slice(0, 300));
  await a.browser.close(); await app.close(); })();
