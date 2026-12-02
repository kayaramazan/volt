import { connect, text, shot, sleep } from './f2-lib';
(async () => { const { page, browser } = await connect('D');
  await page.getByText('Sign in / Create account').first().click(); await sleep(800);
  console.log((await text(page)).slice(0, 400)); console.log(await shot(page, 'D-auth-invite-strip-light'));
  await browser.close(); })();
