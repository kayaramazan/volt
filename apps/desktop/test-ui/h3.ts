import './guide-env';
import { gconnect, snap, sleep, press, closeAll, mask, dialogText } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page);
  await press(page, 'button', '^Collections'); await sleep(500);
  await page.getByText('Payments', { exact: true }).first().hover(); await page.locator('button[aria-label="More actions"]').first().click(); await sleep(400);
  await page.locator('[role=menuitem]').filter({ hasText: /Mocks/ }).first().click(); await sleep(1000);
  const mk = async (name: string, path: string, status: string, bodyTxt: string, first = false) => {
    if (!first) { await press(page, "[role=dialog] button", "^New mock$"); await sleep(700); }
    const inp = page.locator('[role=dialog] input:not([type=checkbox])');
    const n = await inp.count();
    await inp.nth(0).fill(name); await inp.nth(1).fill(status); await inp.nth(2).fill(path); await sleep(200);
    const cm = page.locator('[role=dialog] .cm-content').first();
    if (await cm.count()) { await cm.click(); await page.keyboard.press('Meta+a'); await page.keyboard.type(bodyTxt); }
    await sleep(500); };
  await mk('Get invoice', '/invoices/:id', '200', '{"id":"inv_1001","status":"paid"}', true);
  await mk('Refund created', '/refunds', '201', '{"id":"re_2001","status":"pending"}');
  await sleep(600);
  await press(page, '[role=dialog] button', 'Start server'); await sleep(1500);
  console.log(await dialogText(page));
  await mask(page); await snap(page, 'mock-server-1-dark', '[role=dialog]', 8);
  await closeAll(page);
  await browser.close(); process.exit(0); })();
