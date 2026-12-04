import './guide-env';
import { gconnect, snap, sleep, press, closeAll, mask } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  await page.getByText('Payments', { exact: true }).first().hover(); await page.locator('button[aria-label="More actions"]').first().click(); await sleep(400);
  await page.locator('[role=menuitem]').filter({ hasText: /Mocks/ }).first().click(); await sleep(1000);
  await page.locator('[role=dialog] button', { hasText: /Get invoice/ }).first().evaluate((e: HTMLElement) => e.click()); await sleep(500);
  await mask(page); await snap(page, 'mock-server-1-dark', '[role=dialog]', 8); await closeAll(page);
  await browser.close(); process.exit(0); })();
