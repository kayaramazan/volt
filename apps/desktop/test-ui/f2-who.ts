import { connect, st, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const { page, browser } = await connect(who);
  console.log('expected', st()[who].email, '\nactual', JSON.stringify(await page.evaluate(() => (window as any).volt['auth:status']())).slice(0, 300));
  await browser.close(); })();
