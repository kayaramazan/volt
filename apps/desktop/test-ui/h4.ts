import './guide-env';
import { gconnect, snap, sleep, press, closeAll, mask, dialogText } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  await page.getByText('Payments', { exact: true }).first().hover(); await page.locator('button[aria-label="More actions"]').first().click(); await sleep(400);
  await page.locator('[role=menuitem]').filter({ hasText: /Mocks/ }).first().click(); await sleep(1000);
  for (let i = 0; i < 6; i++) {
    const items = page.locator('[role=dialog] button', { hasText: /^GET\s*New mock$/ }); if (!(await items.count())) break;
    await items.first().evaluate((e: HTMLElement) => e.click()); await sleep(400);
    const inp = page.locator('[role=dialog] input:not([type=checkbox])'); await inp.nth(0).fill(i === 0 ? 'List invoices' : 'Mock ' + i); await inp.nth(2).fill('/invoices'); await sleep(400);
  }
  console.log(await dialogText(page));
  await browser.close(); process.exit(0); })();
