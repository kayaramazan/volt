import './f8-env';
import { connect, shot, sleep, text, volt, sql, st } from './f8-lib';
(async () => { const { page: p } = await connect(); const w1 = '3e9bb87e-5076-4769-b411-984225c8f441';
  console.log('strips before', (await p.evaluate(() => [...document.querySelectorAll('[role=status]')].length)));
  await p.locator('button[aria-label="Dismiss"]').first().evaluate((e: HTMLElement) => e.click()); await sleep(500);
  console.log('strips after dismiss', await p.evaluate(() => [...document.querySelectorAll('[role=status]')].length)); await shot(p, 'lim-refused-dismissed');
  console.log('server count', sql(`select count(*) from api_requests where workspace_id='${w1}'`));
  const list: any[] = (await volt(p, 'apiRequest:list', { workspaceId: w1 })).v as any[]; console.log('local', list.length);
  for (const r of list.slice(0, 3)) console.log('del', JSON.stringify(await volt(p, 'apiRequest:delete', { id: r.id })).slice(0, 80));
  for (let i = 0; i < 6; i++) { await volt(p, 'sync:force', { workspaceId: w1 }); await sleep(6000); const pl: any = (await volt(p, 'sync:status')).v?.plan; console.log('refused', JSON.stringify(pl?.refused), 'server', sql(`select count(*) from api_requests where workspace_id='${w1}' and deleted_at is null`)); if (!pl?.refused?.length) break; }
  console.log('strips final', await p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e) => (e as HTMLElement).innerText)));
  process.exit(0); })();
