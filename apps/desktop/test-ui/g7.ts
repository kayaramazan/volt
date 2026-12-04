import './guide-env';
import { gconnect, snap, sleep, closeAll } from './guide-lib';
(async () => { const { page, browser } = await gconnect();
  if (!(await page.locator('[role=dialog]').count())) { await page.locator('button:has-text("Last edited by")').first().click(); await sleep(1500); }
  await page.locator('[role=dialog] li > button').first().click(); await sleep(1200);
  console.log(await page.evaluate(`document.querySelector('[role=dialog]')?.innerText?.slice(0,700)`));
  await snap(page, 'change-history-1-dark', '[role=dialog]', 8);
  await closeAll(page); await browser.close(); process.exit(0); })();
