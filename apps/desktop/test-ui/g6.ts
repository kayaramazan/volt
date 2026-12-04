import './guide-env';
import { gconnect, snap, sleep, body, press, closeAll } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  await page.getByText(/Post-response 2 logs/).first().click(); await sleep(700);
  await snap(page, 'scripts-1-dark');
  await browser.close(); process.exit(0); })();
