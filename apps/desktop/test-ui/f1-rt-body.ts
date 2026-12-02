import { realClick, connect, shotDir, sleep } from './f1-lib';
(async () => {
  const dir = shotDir('f1-rt'); const { page, browser } = await connect('B');
  const hint = () => page.locator('text=View-only workspace').count();
  const close = async () => { await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => ['Dismiss','Close'].includes(x.getAttribute('aria-label')||'') || x.title==='Dismiss'); (b as any)?.click(); }); await sleep(400); };
  await realClick(page, page.locator('button').filter({ hasText: /^Body/ })); await sleep(500);
  await close(); console.log('hint after dismiss', await hint());
  const box = await page.locator('.cm-content').first().boundingBox(); console.log('box', JSON.stringify(box));
  await page.mouse.click(box!.x + 20, box!.y + 8); await sleep(200);
  console.log('focus in cm:', await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')));
  await page.keyboard.type('Q'); await sleep(600);
  console.log('hint after body typing (real click):', await hint(), JSON.stringify(await page.locator('.cm-content').first().innerText()));
  await page.screenshot({ path: dir + '/4-body-hint2.png' });
  await browser.close();
})();
