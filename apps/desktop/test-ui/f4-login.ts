import './f4-env';
import { connect, st, login, text, sleep, type Who } from './f4-lib';
(async () => { const who = process.argv[2] as Who; const s = st(); const { page, browser } = await connect(who);
  await login(page, s[who].email, s.pw); await sleep(4000); console.log((await text(page)).slice(0, 400)); await browser.close(); process.exit(0); })();
