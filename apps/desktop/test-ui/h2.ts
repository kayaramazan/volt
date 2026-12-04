import './guide-env';
import { gconnect, snap, sleep, press, closeAll, mask } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  const btns = page.locator('button:has-text("⇆")');
  await btns.nth(0).click(); await sleep(300); await btns.nth(7).click(); await sleep(400);
  await press(page, 'button', '^\\s*Diff'); await sleep(1200); await mask(page);
  await snap(page, 'history-1-dark');
  await closeAll(page);
  await browser.close(); process.exit(0); })();
