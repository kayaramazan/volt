import fs from 'node:fs';
import { connect, shot, sleep, login, setTheme, text, SCRATCH, openSettings } from './f2-lib';
(async () => { const s = JSON.parse(fs.readFileSync(`${SCRATCH}/smtp-state.json`, 'utf8')); const { page, browser } = await connect('E'); await setTheme(page, 'dark');
  if (!(await page.locator('input[type=password]').count())) { const so = page.getByText('Sign in / Create account'); if (await so.count()) await so.first().click(); else { await openSettings(page); await page.getByRole('button', { name: /Sign out/ }).first().click(); await sleep(1500); } }
  await sleep(500); await page.getByText('Forgot password?').count(); await login(page, s.email, s.pw); await sleep(2000); console.log((await text(page)).slice(0, 120).replace(/\n/g, ' | ')); await shot(page, 'R2-verify-banner-dark'); await browser.close(); })();
