import { connect, text, shot, sleep, openSettings, setTheme } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const th = (process.argv[2] ?? 'light') as any; const name = process.argv[3] ?? 'Personal One';
  await setTheme(page, th); await page.keyboard.press('Escape');
  console.log(await page.locator('header button, button').evaluateAll((bs) => bs.slice(0, 8).map((b) => b.getAttribute('title') || b.getAttribute('aria-label') || (b.textContent || '').trim())));
  await page.locator('button[title*="workspace" i], button[aria-label*="workspace" i]').filter({ hasNotText: 'Team' }).first().click().catch(async () => console.log('no new ws btn')); await sleep(600);
  const t = await text(page); console.log(t.slice(0, 600)); await shot(page, `A-newws-${th}`);
  await browser.close(); })();
