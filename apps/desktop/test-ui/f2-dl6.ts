import { connect, text, shot, sleep, deepLink, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const { page, browser } = await connect(who);
  await deepLink(who, process.argv[3]); const t = await text(page); console.log('toast:', t.match(/isn.t valid[^\n]*|invalid[^\n]*|Email verified[^\n]*/)?.[0]); console.log(await shot(page, `${who}-${process.argv[4]}`));
  await browser.close(); })();
