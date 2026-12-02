import { connect, text, shot, sleep, deepLink } from './f2-lib';
(async () => { const { page, browser } = await connect('D');
  await page.locator('[role=dialog]').getByRole('button', { name: 'Sign out' }).click(); await sleep(2000);
  console.log('AFTER SIGNOUT:\n' + (await text(page)).slice(0, 400)); await shot(page, 'D-mismatch-signout-light');
  await deepLink('D', 'volt://invite/short'); console.log('MALFORMED toast:', (await text(page)).match(/isn't valid[^\n]*|This invite link[^\n]*/)?.[0]); await shot(page, 'D-malformed-light');
  await browser.close(); })();
