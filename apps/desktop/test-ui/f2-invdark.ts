import { connect, text, shot, sleep, deepLink, st, api, setTheme } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('D'); await setTheme(page, 'dark'); await sleep(2500);
  const inv = (await api('POST', `/teams/${s.team.id}/invite`, s.A.token, { email: s.D.email, role: 'EDITOR' })).body;
  await deepLink('D', 'volt://invite/' + inv.code); await sleep(1200);
  console.log((await page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop()?.textContent))); await shot(page, 'R2-invite-confirm-dark');
  await browser.close(); })();
