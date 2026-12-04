import './guide-env';
import { gconnect, snap, sleep, press, closeAll, mask, clickLeaf, evalp } from './guide-lib';
(async () => {
  const b = await gconnect('B'); await closeAll(b.page); await clickLeaf(b.page, 'List invoices'); await b.page.bringToFront(); await sleep(1500);
  console.log('B vis', await evalp(b.page, 'document.visibilityState+" "+document.hasFocus()'));
  const a = await gconnect('A'); await a.page.bringToFront(); await closeAll(a.page); await sleep(500);
  await b.page.bringToFront(); await sleep(3000); await a.page.bringToFront(); await sleep(5000);
  console.log('A vis', await evalp(a.page, 'document.visibilityState+" "+document.hasFocus()'));
  await mask(a.page); await snap(a.page, 'comments-and-notifications-3-dark');
  process.exit(0); })();
