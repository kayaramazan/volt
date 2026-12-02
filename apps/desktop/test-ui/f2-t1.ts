import { connect, st, login, openTeams, text, shot, sleep, setTheme, type Who } from './f2-lib';
(async () => {
  const who = process.argv[2] as Who; const s = st();
  const { page, browser } = await connect(who);
  await page.keyboard.press('Escape');
  const t0 = await text(page);
  if (/Sign in|Welcome/i.test(t0) && await page.locator('input[type="password"]').count()) { await login(page, s[who].email, s.pw); }
  await openTeams(page); await sleep(500);
  console.log((await text(page)).slice(0, 1500));
  await shot(page, `${who}-teams-collapsed-dark`);
  await browser.close();
})();
