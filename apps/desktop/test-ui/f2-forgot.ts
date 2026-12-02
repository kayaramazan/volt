import { connect, text, shot, sleep, st, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const th = process.argv[3] ?? 'light'; const { page, browser } = await connect(who);
  // tab order
  await page.locator('input[type="password"]').first().focus(); await page.keyboard.press('Tab');
  console.log('tab after password ->', await page.evaluate(() => document.activeElement?.textContent));
  await page.keyboard.press('Tab'); console.log('next ->', await page.evaluate(() => document.activeElement?.textContent));
  await page.getByText('Forgot password?').click(); await sleep(500);
  console.log('focus:', await page.evaluate(() => (document.activeElement as any)?.type));
  console.log((await text(page)).slice(0, 500)); await shot(page, `forgot-step1-${th}`);
  await page.keyboard.type(st()[who].email); await page.keyboard.press('Enter'); await sleep(1500);
  console.log((await text(page)).slice(0, 600)); console.log(await shot(page, `forgot-step2-${th}`));
  await browser.close(); })();
