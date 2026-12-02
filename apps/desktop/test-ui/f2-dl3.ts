import { connect, text, shot, sleep, st, login } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('D');
  await login(page, s.D.email, s.pw); await sleep(1500);
  console.log((await text(page)).slice(0, 700)); console.log(await shot(page, 'D-invite-confirm-light'));
  console.log('dialogs', await page.locator('[role=dialog]').count(), 'focus', await page.evaluate(() => (document.activeElement as HTMLElement)?.getAttribute('aria-label') || document.activeElement?.textContent));
  await browser.close(); })();
