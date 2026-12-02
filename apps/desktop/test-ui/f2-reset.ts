import fs from 'node:fs';
import { connect, text, shot, sleep, login, deepLink, SCRATCH } from './f2-lib';
import { tokenFor } from './f2-mail';
(async () => { const s = JSON.parse(fs.readFileSync(`${SCRATCH}/smtp-state.json`, 'utf8')); const { page, browser } = await connect('E'); const th = process.argv[2] ?? 'light';
  // sign out via settings
  await page.locator('button[title="Settings"]').first().click().catch(async () => { await page.getByText('U', { exact: true }).first().click(); }); await sleep(500);
  const so = page.getByRole('button', { name: /Sign out/ }); console.log('signout btn', await so.count()); await so.first().click(); await sleep(1500);
  await page.getByText('Sign in / Create account').first().click().catch(() => {}); await sleep(400);
  await page.getByText('Forgot password?').click(); await sleep(400);
  await page.locator('input[type=email]').fill(s.email); await page.keyboard.press('Enter'); await sleep(1800);
  console.log('STEP2:\n' + (await text(page)).slice(0, 500)); await shot(page, `E-forgot-inbox-${th}`);
  const rs = page.getByRole('button', { name: 'Resend' }); console.log('resend count', await rs.count()); if (await rs.count()) { await rs.click(); await sleep(150); console.log('resend disabled during', await rs.isDisabled()); await sleep(1500); console.log((await text(page)).match(/Please wait[^\n]*/)?.[0]); await shot(page, `E-forgot-resend-${th}`); }
  const tok = tokenFor('reset', s.email); console.log('reset token', !!tok);
  await deepLink('E', 'volt://reset/' + tok); console.log('RESET FORM:\n' + (await text(page)).slice(0, 400)); await shot(page, `E-reset-form-${th}`);
  console.log('focus', await page.evaluate(() => (document.activeElement as HTMLInputElement)?.placeholder));
  const ins = page.locator('input[type=password]'); await ins.nth(0).fill('Newpass!2345'); await ins.nth(1).fill('Different!999'); await page.keyboard.press('Enter'); await sleep(500);
  console.log('mismatch:', (await text(page)).match(/Passwords don[^\n]*/)?.[0]); await shot(page, `E-reset-mismatch-${th}`);
  await ins.nth(1).fill('Newpass!2345'); await page.keyboard.press('Enter'); await sleep(2000);
  console.log('SUCCESS:\n' + (await text(page)).slice(0, 300)); await shot(page, `E-reset-success-${th}`);
  fs.writeFileSync(`${SCRATCH}/smtp-state.json`, JSON.stringify({ ...s, pw: 'Newpass!2345' }));
  // invalid/used token
  await deepLink('E', 'volt://reset/' + tok); const ins2 = page.locator('input[type=password]'); await ins2.nth(0).fill('Another!2345'); await ins2.nth(1).fill('Another!2345'); await page.keyboard.press('Enter'); await sleep(1800);
  console.log('USED TOKEN:\n' + (await text(page)).slice(0, 400)); await shot(page, `E-reset-invalid-${th}`);
  await browser.close(); })();
