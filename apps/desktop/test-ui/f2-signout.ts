import { connect, st, login, text, sleep, openSettings, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const { page, browser } = await connect(who);
  if (!(await page.locator('input[type=password]').count())) { const so = page.getByText('Sign in / Create account'); if (await so.count()) await so.first().click(); else { await openSettings(page); await page.getByRole('button', { name: /Sign out/ }).first().click(); await sleep(1500); } }
  if (!(await page.locator('input[type=password]').count())) { const so = page.getByText('Sign in / Create account'); if (await so.count()) { await so.first().click(); await sleep(500); } }
  await login(page, st()[who].email, st().pw); await sleep(1500); console.log(who, (await text(page)).slice(0, 80).replace(/\n/g, ' | ')); await browser.close(); })();
