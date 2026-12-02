import { connect, text, shot, sleep } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const th = process.argv[2] ?? 'light';
  console.log('focus', await page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('aria-label') || document.activeElement?.textContent));
  await page.locator('[role=dialog]').last().getByRole('button', { name: /^Move$/ }).click(); await sleep(300); await shot(page, `A-moving-${th}`); await sleep(1800);
  const t = await text(page); console.log(t.slice(0, 80), '| toast:', t.match(/Moved to[^\n]*/)?.[0]); await shot(page, `A-moved-${th}`);
  await browser.close(); })();
