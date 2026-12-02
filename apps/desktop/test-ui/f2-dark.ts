import { connect, text, shot, sleep, setTheme } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); await setTheme(page, 'dark'); await sleep(500);
  console.log((await text(page)).slice(0, 120).replace(/\n/g, ' | ')); // reset form may be lost on reload
  const back = page.getByText('Cancel'); 
  if (!(await page.locator('input[type=password]').count())) { await page.getByText('Sign in / Create account').first().click().catch(() => {}); await sleep(500); }
  await shot(page, 'R2-auth-login-dark');
  await page.getByText('Forgot password?').click(); await sleep(400); await shot(page, 'R2-forgot-step1-dark');
  await page.locator('input[type=email]').fill('someone@example.com'); await page.keyboard.press('Enter'); await sleep(1500); await shot(page, 'R2-forgot-step2-dark');
  await browser.close(); })();
