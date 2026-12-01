// Open the environment editor on app <who>; dump fields; screenshot. tsx test-ui/f1-env-view.ts <A|B> <theme> <tag>
import { realClick, connect, setTheme, shotDir, sleep } from './f1-lib';
(async () => {
  const who = process.argv[2] as 'A' | 'B'; const theme = process.argv[3] as any; const tag = process.argv[4] ?? 'env';
  const { page, browser } = await connect(who); await page.evaluate('window.__name = (f) => f');
  await setTheme(page, theme);
  await realClick(page, page.locator('button[title="Manage environments"]')); await sleep(800);
  // choose env to edit if a list shows
  const txt = await page.evaluate(() => document.body.innerText); console.log(txt.slice(txt.indexOf('Environments') > 0 ? txt.indexOf('Environments') : 0).slice(0, 700));
  await page.screenshot({ path: shotDir('f1-env') + `/${who}-${theme}-${tag}-list.png` });
  await browser.close();
})();
