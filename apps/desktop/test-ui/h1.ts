import './guide-env';
import { gconnect, snap, sleep, body, press, closeAll, clickLeaf, mask } from './guide-lib';
const T = 'button,[role=tab]';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  // requests-1
  await press(page, 'button', '^Collections'); await sleep(500);
  await clickLeaf(page, 'Get invoice'); await sleep(600); await press(page, T, '^Auth'); await sleep(700); await mask(page); await snap(page, 'requests-1-dark');
  // history-1
  await clickLeaf(page, 'List invoices'); await sleep(500);
  await press(page, 'button', '^History'); await sleep(600);
  const btns = page.locator('button:has-text("⇆")'); console.log(await btns.count());
  console.log((await page.evaluate(`document.body.innerText`)).slice(0,500));
  await browser.close(); process.exit(0); })();
