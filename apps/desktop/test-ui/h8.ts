import './guide-env';
import { gconnect, dark, snap, sleep, press, closeAll, mask, clickLeaf, dialogText, body } from './guide-lib';
import { openSettings } from './f8-lib';
(async () => {
  const b = await gconnect('B'); await dark(b.page); await closeAll(b.page); await clickLeaf(b.page, 'List invoices'); await sleep(500);
  const c = await gconnect('C'); await dark(c.page); await closeAll(c.page); await clickLeaf(c.page, 'List invoices'); await sleep(2500);
  await mask(c.page); await snap(c.page, 'teams-2-dark');
  const a = await gconnect('A'); await closeAll(a.page); await press(a.page, 'button', '^Collections'); await clickLeaf(a.page, 'List invoices'); await sleep(4000);
  await mask(a.page); await snap(a.page, 'comments-and-notifications-3-dark');
  await openSettings(a.page); console.log(await dialogText(a.page)); await snap(a.page, 'account-and-sync-1-dark', '[role=dialog]', 8); await closeAll(a.page);
  await a.page.locator('button:has-text("MCP")').first().evaluate((e: HTMLElement) => e.click()); await sleep(900);
  console.log(await dialogText(a.page)); await mask(a.page); await snap(a.page, 'mcp-and-plugins-1-dark', '[role=dialog]', 8); await closeAll(a.page);
  process.exit(0); })();
