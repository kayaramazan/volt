import './f8-env';
import { connect, shot, sleep, text, click, volt, closeAll, setTheme } from './f8-lib';
(async () => { const { page: p } = await connect(); const w1 = '3e9bb87e-5076-4769-b411-984225c8f441';
  if (false) {} const cols: any[] = (await volt(p, 'collection:list', { workspaceId: w1 })).v as any[]; const col = cols.find((c) => c.name === 'Bulk');
  const mocks = Array.from({ length: 18 }, (_, i) => ({ id: crypto.randomUUID(), method: 'GET', path: '/m' + i, status: 200, body: 'ok', headers: [], enabled: true, delayMs: 0 }));
  console.log(JSON.stringify(await volt(p, 'collection:update', { id: col.id, mocks })).slice(0, 200));
  await p.reload(); await sleep(3000); await p.evaluate('window.__name=(f)=>f');
  await p.evaluate(() => { const b = document.querySelector('button[title="Back to requests"]') as HTMLElement; b?.click(); }); await sleep(800);
  await p.locator('button[aria-label="More actions"]').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
  await shot(p, 'lim-mocks-menu'); const mk = p.getByText(/^Mocks…/); console.log('mocks item', await mk.count());
  if (await mk.count()) { await mk.first().evaluate((e: HTMLElement) => e.click()); await sleep(900); console.log((await text(p)).replace(/\n+/g, ' / ').slice(-400)); await shot(p, 'lim-mocks-near-light'); await closeAll(p); await setTheme(p, 'dark'); }
  process.exit(0); })();
