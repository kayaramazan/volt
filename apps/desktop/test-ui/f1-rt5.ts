// Re-test 5: dirty-dot regression on A. tsx test-ui/f1-rt5.ts
import { realClick, connect, setTheme, shotDir, sleep, volt, state } from './f1-lib';
(async () => {
  const st = state(); const dir = shotDir('f1-rt'); const id = st.seed.reqs[2];
  const { page, browser } = await connect('A'); await page.evaluate('window.__name = (f) => f');
  const dialogs: string[] = []; page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  await volt(page, 'apiRequest:update', { id, url: '{{host}}/ping/:id?x=1&y=2', queryParams: [{ id: 'q1', key: 'x', value: '1', enabled: true }, { id: 'q2', key: 'y', value: '2', enabled: true }], pathVariables: [{ id: 'p1', key: 'id', value: '5', enabled: true }] });
  await setTheme(page, 'light');
  const dots = () => page.locator('[aria-label="Unsaved changes"]').count();
  const shot = async (n: string) => { await page.screenshot({ path: `${dir}/5-${n}.png` }); };
  const log = async (l: string) => console.log(l.padEnd(34), 'dots=', await dots());
  await page.getByText('Plain ping').first().evaluate((e: HTMLElement) => e.click()); await sleep(1200);
  await realClick(page, page.locator('button').filter({ hasText: /^Params/ })); await sleep(500);
  await log('open (params in URL)'); await shot('open');
  const url = page.locator('input[placeholder*="api.example.com"]').first();
  console.log('url:', await url.inputValue());
  await url.click(); await page.keyboard.press('End'); await page.keyboard.type('z'); await sleep(500); await log('edit URL'); await shot('edit-url');
  await page.keyboard.press('Backspace'); await sleep(500); await log('undo URL edit (backspace)');
  const pv = page.locator('input[placeholder="Value"]');
  console.log('value inputs:', await pv.count(), await pv.evaluateAll((l: any[]) => l.map((e) => e.value)));
  const x = pv.first(); await x.click(); await page.keyboard.press('End'); await page.keyboard.type('9'); await sleep(500); await log('edit param row'); await shot('edit-param');
  await page.keyboard.press('Backspace'); await sleep(500); await log('undo param edit');
  await page.keyboard.type('7'); await sleep(400); await log('param edit again');
  await realClick(page, page.locator('button').filter({ hasText: /^Save/ })); await sleep(900); await log('after Save'); await shot('saved');
  // path variable
  const all = await pv.evaluateAll((l: any[]) => l.map((e) => e.value)); console.log('values now', all);
  const idx = all.indexOf('5'); console.log('path var value idx', idx);
  if (idx >= 0) { const e = pv.nth(idx); await e.click(); await page.keyboard.press('End'); await page.keyboard.type('6'); await sleep(500); await log('edit path var'); await shot('edit-pathvar'); }
  // close dirty tab prompts
  const before = dialogs.length;
  await page.locator('button[aria-label="Close tab"]').first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(600);
  console.log('dirty close -> dialogs:', dialogs.slice(before), 'app dialog:', await page.locator('[role=dialog],[role=alertdialog]').allInnerTexts());
  await shot('close-dirty'); await page.keyboard.press('Escape'); await sleep(300);
  // revert via Save, then close clean
  await realClick(page, page.locator('button').filter({ hasText: /^Save/ })); await sleep(900); await log('after Save 2');
  const b2 = dialogs.length;
  await page.locator('button[aria-label="Close tab"]').first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(600);
  console.log('clean close -> dialogs:', dialogs.slice(b2), 'app dialog:', await page.locator('[role=dialog],[role=alertdialog]').count(), 'tabs left:', await page.locator('button[aria-label="Close tab"]').count());
  await browser.close();
})();
