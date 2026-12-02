import { connect, st, login, text, sleep, type Who } from './f3-lib';
(async () => { const who = process.argv[2] as Who; const s = st(); const { page, browser } = await connect(who);
  await login(page, s[who].email, s.pw); await sleep(2500); console.log((await text(page)).slice(0, 300)); await browser.close(); })();
