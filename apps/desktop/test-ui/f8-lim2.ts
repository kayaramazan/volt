import './f8-env';
import { asUser, shot, sleep, text, closeAll, click, volt, setTheme, connect, st } from './f8-lib';
(async () => {
  const { page: p } = await asUser('LIM'); await sleep(4000);
  const wl: any = (await volt(p, 'workspace:list')).v; const w1 = wl.personal.find((w: any) => w.name === 'W1'); console.log('W1', w1?.id, wl.personal.length);
  await click(p, 'header button:has(svg.lucide-chevron-down)'); await sleep(500); await p.getByText('W1', { exact: true }).last().evaluate((e: HTMLElement) => e.click()); await sleep(1500);
  const col: any = (await volt(p, 'collection:create', { workspaceId: w1.id, name: 'Bulk', parentId: null })).v;
  const mk = (from: number, to: number) => p.evaluate(async ([ws, c, a, b]) => { for (let i = a as number; i < (b as number); i++) await (window as any).volt['apiRequest:create']({ workspaceId: ws, collectionId: c, name: 'r' + i, method: 'GET', url: 'http://127.0.0.1:1/r' + i }); }, [w1.id, col.id, from, to] as const);
  await mk(0, 455); await p.reload(); await sleep(3000); await p.evaluate('window.__name=(f)=>f');
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^\s*\+?\s*Request/.test(x.innerText)) as HTMLElement; b?.click(); }); await sleep(900);
  console.log('455 modal:', (await text(p)).replace(/\n+/g, ' / ').slice(-260)); await shot(p, 'lim-req-near-light'); await setTheme(p, 'dark'); await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^\s*\+?\s*Request/.test(x.innerText)) as HTMLElement; b?.click(); }); await sleep(900); await shot(p, 'lim-req-near-dark'); await closeAll(p);
  await mk(455, 503); await sleep(500);
  for (let i = 0; i < 8; i++) { await sleep(8000); const pl = (await volt(p, 'sync:status')).v?.plan; console.log('t+', (i + 1) * 8, JSON.stringify(pl?.refused), JSON.stringify(pl?.pending)); if (pl?.refused?.length) break; }
  await volt(p, 'sync:force', { workspaceId: w1.id }); await sleep(8000);
  const st2: any = (await volt(p, 'sync:status')).v; console.log('status', JSON.stringify(st2).slice(0, 500));
  console.log('strips:', await p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e) => (e as HTMLElement).innerText)));
  console.log('sync pill:', await p.evaluate(() => { const b = [...document.querySelectorAll('header button, button')].find((x) => /^(Synced|Syncing|Offline|Sync error|Conflict|\d+ pending)/.test((x as HTMLElement).innerText.trim())) as HTMLElement; return [b?.innerText, b?.title, getComputedStyle(b).color]; }));
  await shot(p, 'lim-refused-dark'); await setTheme(p, 'light'); await sleep(1500); await shot(p, 'lim-refused-light');
  console.log('local count after:', ((await volt(p, 'apiRequest:list', { workspaceId: w1.id })).v as any[])?.length);
  process.exit(0);
})();
