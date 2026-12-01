import { connect, volt, setTheme, shotDir, sleep } from './f1-lib';
(async () => {
  const { page, browser } = await connect('B');
  await volt(page, 'sync:force', {}); await sleep(3000);
  console.log(JSON.stringify(await volt(page, 'workspace:list')).slice(0, 500));
  await setTheme(page, (process.argv[2] ?? 'light') as any);
  await page.screenshot({ path: shotDir('peek') + '/B-after.png' });
  console.log(await page.evaluate(() => document.body.innerText.slice(0, 500)));
  await browser.close();
})();
