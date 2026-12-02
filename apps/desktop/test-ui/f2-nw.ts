import { connect, sleep, shot } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape');
  await page.locator('button[title="New workspace"]').click(); await sleep(800);
  console.log(await page.evaluate(() => document.querySelector('[role=dialog]')?.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')));
  console.log(await page.evaluate(() => document.querySelectorAll('[role=dialog] [role=combobox]').length, ), await shot(page, 'nw-debug'));
  await browser.close(); })();
