// Re-test 6: discard flow on B. tsx test-ui/f1-rt6.ts
import { realClick, connect, setTheme, shotDir, sleep, volt, state } from './f1-lib';
(async () => {
  const st = state(); const dir = shotDir('f1-rt');
  const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  let native = 0; page.on('dialog', async (d) => { native++; console.log('NATIVE DIALOG', d.message()); await d.accept(); });
  await setTheme(page, 'light');
  const shot = async (n: string) => { const p = `${dir}/${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const t0 = await page.evaluate(() => document.body.innerText);
  console.log('indicator:', /Discard local changes/.test(t0), 'Sync error present:', /Sync error/i.test(t0));
  await shot('6-indicator');
  const btn = page.locator('button').filter({ hasText: /Discard local changes/ });
  await realClick(page, btn); await sleep(600); await shot('6-dialog');
  const dlg = await page.evaluate(() => { const d = document.querySelector('[role=dialog],[role=alertdialog]') as HTMLElement; return d ? { text: d.innerText, focus: (document.activeElement as HTMLElement)?.innerText } : null; });
  console.log('app dialog:', JSON.stringify(dlg), 'native:', native);
  await page.keyboard.press('Escape'); await sleep(500);
  console.log('after Escape dialog open:', await page.locator('[role=dialog],[role=alertdialog]').count(), 'viewOnlyPending', JSON.stringify(((await volt(page, 'sync:status')) as any).v.viewOnlyPending));
  await realClick(page, btn); await sleep(600);
  console.log('focused before Enter:', await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText));
  await page.keyboard.press('Enter'); await sleep(2500); await shot('6-after-discard');
  const r: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] });
  console.log('name:', r.v.name, 'sync:', JSON.stringify(((await volt(page, 'sync:status')) as any).v), 'native total', native);
  console.log('indicator still:', /Discard local changes/.test(await page.evaluate(() => document.body.innerText)));
  await browser.close();
})();
