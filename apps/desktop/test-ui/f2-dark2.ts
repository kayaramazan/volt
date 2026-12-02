import { connect, text, shot, sleep } from './f2-lib';
(async () => { const { page, browser } = await connect('A');
  await page.getByRole('button', { name: 'Cancel' }).click().catch(() => {}); await sleep(500);
  await page.getByText('Forgot password?').click(); await sleep(400); await shot(page, 'R2-forgot-step1-dark');
  await page.locator('input[type=email]').fill('someone@example.com'); await page.keyboard.press('Enter'); await sleep(1500); await shot(page, 'R2-forgot-step2-dark');
  console.log((await text(page)).slice(0, 200).replace(/\n/g, ' | ')); await browser.close(); })();
