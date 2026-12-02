import { connect, text, shot, sleep, api, st } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const s = st(); const th = process.argv[2] ?? 'light';
  if (!(await text(page)).includes('MEMBERS (3)\nUser')) { await page.getByText(/Members \(\d+\)/).first().click(); await sleep(800); }
  const t = await text(page); console.log(t.slice(t.indexOf('MEMBERS'), t.indexOf('MEMBERS') + 700)); await shot(page, `A-pending-${th}`);
  console.log(await page.locator('[role=dialog] button').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()).filter(Boolean)));
  await browser.close(); })();
