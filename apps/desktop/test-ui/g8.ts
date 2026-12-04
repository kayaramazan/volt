import './guide-env';
import fs from 'node:fs';
import { gconnect, snap, sleep, closeAll, api, st, SCRATCH } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); const s = st(); const sd = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8')); await closeAll(page);
  const post = (tok: string, b: string) => api('POST', '/collab/comments', tok, { workspaceId: sd.ws, table: 'request', rowId: sd.r[0], body: b }, s.api);
  console.log((await post(s.B.token, `<@${s.A.id}> can we raise the default page size? Customers keep asking for more rows.`)).status);
  console.log((await post(s.C.token, 'Agreed, 25 looks like a good default.')).status);
  await sleep(1500);
  // folder access
  await page.getByText('Payments', { exact: true }).first().hover(); await sleep(300);
  await page.locator('button[aria-label="More actions"]').first().click(); await sleep(400);
  await page.locator('[role=menuitem]').filter({ hasText: /Folder access/ }).first().click(); await sleep(1500);
  console.log(await page.evaluate(`document.querySelector('[role=dialog]')?.innerText?.slice(0,500)`));
  await snap(page, 'folder-permissions-1-dark', '[role=dialog]', 8); await closeAll(page);
  // notifications
  await page.locator('button[title="Notifications"]').click(); await sleep(1500);
  console.log(await page.evaluate(`document.querySelector('[role=dialog]')?.innerText?.slice(0,400)`));
  await snap(page, 'comments-and-notifications-2-dark', '[role=dialog]', 8); await closeAll(page);
  await browser.close(); process.exit(0); })();
