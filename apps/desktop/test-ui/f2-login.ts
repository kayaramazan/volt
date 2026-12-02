import { connect, st, login, text, sleep, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const s = st(); const { page, browser } = await connect(who);
  const back = page.getByText('Back to sign in'); if (await back.count()) { await back.first().click(); await sleep(400); }
  const so = page.getByText('Sign in / Create account'); if (await so.count()) { await so.first().click(); await sleep(500); }
  await login(page, s[who].email, s.pw); await sleep(1500); console.log((await text(page)).slice(0, 300)); await browser.close(); })();
