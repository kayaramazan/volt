import { connect, text, shot, sleep, clickText, type Who } from './f2-lib';
(async () => { const { page, browser } = await connect(process.argv[2] as Who);
  await page.getByText('Sign in / Create account').first().click(); await sleep(800);
  console.log((await text(page)).slice(0, 800)); console.log(await shot(page, 'auth-login-light'));
  await browser.close(); })();
