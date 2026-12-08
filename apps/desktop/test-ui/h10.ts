import './guide-env';
import { gconnect, snap, sleep, closeAll, mask } from './guide-lib';
import { openSettings } from './f8-lib';
(async () => { const { page, browser } = await gconnect('A'); await closeAll(page); await openSettings(page); await sleep(500);
  await page.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n: Node | null; while ((n = w.nextNode())) { if ((n.nodeValue ?? '').includes('/private/tmp')) n.nodeValue = '~/Library/Application Support/@volt/desktop/volt.db'; } });
  await mask(page); await snap(page, 'account-and-sync-1-dark', '[role=dialog]', 8); await closeAll(page);
  process.exit(0); })();
