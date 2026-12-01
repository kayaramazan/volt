import { connect, shotDir, setTheme } from './f1-lib';
(async () => {
  const who = process.argv[2] as 'A'|'B'|'C'; const name = process.argv[3] ?? 'peek';
  const { page, browser } = await connect(who);
  if (process.argv[4]) await setTheme(page, process.argv[4] as any);
  const p = shotDir('peek') + `/${who}-${name}.png`; await page.screenshot({ path: p }); console.log(p);
  console.log(await page.evaluate(() => document.body.innerText.slice(0, 600)));
  await browser.close();
})();
