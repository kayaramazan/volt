import './guide-env';
import fs from 'node:fs';
import { gconnect, snap, sleep, body, press, closeAll, volt, SCRATCH } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page); const sd = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8'));
  const e: any = ((await volt(page, 'env:list', { workspaceId: sd.ws })).v as any[]).find((x) => x.name === 'Production');
  const vars = e.variables;
  const swap = (u: string) => volt(page, 'env:update', { id: e.id, variables: vars.map((v: any) => v.key === 'baseUrl' ? { ...v, value: u } : v) });
  await swap('https://api.example.com'); await sleep(500);
  await page.locator('button[title="Manage environments"]').click(); await sleep(900);
  await snap(page, 'variables-1-dark', '[role=dialog]', 8); await closeAll(page);
  await swap('http://127.0.0.1:9477');
  const t = page.getByText('Get access token', { exact: true }); if (!(await t.count())) { await page.getByText('Auth', { exact: true }).first().click(); await sleep(400); }
  await page.getByText('Get access token', { exact: true }).first().click(); await sleep(800);
  await press(page, 'button,[role=tab]', '^Scripts'); await sleep(600);
  console.log((await body(page)).slice(250, 800));
  await browser.close(); process.exit(0); })();
