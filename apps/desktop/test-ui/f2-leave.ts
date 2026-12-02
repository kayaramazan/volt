import { connect, text, shot, sleep, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const th = process.argv[3]; const confirm = process.argv[4] === 'confirm'; const { page, browser } = await connect(who);
  await page.getByRole('button', { name: 'Leave team' }).first().click(); await sleep(500);
  console.log(await page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop()?.textContent)); await shot(page, `${who}-leave-dialog-${th}`);
  console.log('focus', await page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('aria-label') || document.activeElement?.textContent));
  if (confirm) { await page.locator('[role=dialog]').last().getByRole('button', { name: 'Leave team' }).click(); await sleep(2000); console.log((await text(page)).slice(0, 400)); await shot(page, `${who}-left-${th}`); }
  else { await page.keyboard.press('Escape'); await sleep(300); }
  await browser.close(); })();
