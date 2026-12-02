import { connect, openTeams, text, shot, sleep, st, login } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('D');
  await page.getByText('Sign in / Create account').first().click().catch(() => {}); await sleep(300); await login(page, s.D.email, s.pw); await sleep(1500);
  await page.keyboard.press('Escape'); await openTeams(page); await sleep(500);
  let t = await text(page); console.log(t.slice(t.indexOf('YOUR TEAMS'), t.indexOf('YOUR TEAMS') + 250)); await shot(page, 'D-owner-light');
  await page.getByRole('button', { name: 'Delete team' }).first().click(); await sleep(400);
  const d = page.locator('[role=dialog]').last(); await d.locator('input').fill('Acme Team'); await shot(page, 'D-delete-typed-light'); await d.locator('input').press('Enter'); await sleep(300); await shot(page, 'D-deleting-light'); await sleep(2000);
  t = await text(page); console.log('delete toast:', t.match(/Team deleted[^\n]*/)?.[0], '| team gone:', !t.includes('Acme Team')); await shot(page, 'D-deleted-light');
  await browser.close(); })();
