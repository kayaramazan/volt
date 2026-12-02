// Re-test 2,3,4,5(viewer part) on B. tsx test-ui/f1-rt-viewer.ts
import { realClick, connect, setTheme, shotDir, sleep } from './f1-lib';
(async () => {
  const dir = shotDir('f1-rt');
  const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  await setTheme(page, 'light');
  const shot = async (n: string) => { const p = `${dir}/${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const hint = () => page.locator('text=View-only workspace').count();
  const txt = () => page.evaluate(() => document.body.innerText);
  // 3 empty state
  await shot('3-viewer-empty'); const t = await txt();
  console.log('3 empty: "New request" present:', /New request/i.test(t.replace(/\n/g,' ')), 'Import present:', /\bImport\b/.test(t));
  await page.getByText('Post json').first().evaluate((e: HTMLElement) => e.click()); await sleep(700);
  // 2 settings tab
  await realClick(page, page.locator('button').filter({ hasText: /^Settings/ })); await sleep(500);
  await page.locator('button[aria-label="Close"],button[title="Dismiss"]').first().click({ timeout: 500 }).catch(() => {});
  await shot('2-settings');
  console.log('2 settings controls:', await page.evaluate(() => [...document.querySelectorAll('main input, main select, main button[role=switch], main [role=switch], main [role=checkbox]')].map((e: any) => `${e.tagName}:${e.type||e.getAttribute('role')}:${e.disabled?'DIS':e.readOnly?'RO':'RW'}:${e.getAttribute('aria-checked')??e.checked??e.value}`).join(' | ')));
  // dismiss hint (X at right of banner)
  const closeBanner = async () => { await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => x.getAttribute('aria-label') === 'Dismiss' || x.getAttribute('aria-label') === 'Close' || x.title === 'Dismiss'); (b as any)?.click(); }); await sleep(300); };
  await closeBanner(); console.log('2 hint after dismiss:', await hint());
  const toggles = page.locator('main [role=switch], main input[type=checkbox], main input[type=number]');
  const n = await toggles.count(); console.log('2 settings toggle count', n);
  if (n) { await toggles.first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(400); }
  console.log('2 hint after change attempt:', await hint()); await shot('2-settings-after-change');
  // 4 URL input + body
  await closeBanner(); console.log('4 hint dismissed:', await hint());
  const url = page.locator('input[placeholder*="api.example.com"]').first();
  await url.click({ force: true }).catch(() => {}); await page.keyboard.type('x'); await sleep(400);
  console.log('4 hint after URL typing:', await hint(), 'count', await hint(), 'url value', await url.inputValue()); await shot('4-url-hint');
  await closeBanner();
  await realClick(page, page.locator('button').filter({ hasText: /^Body/ })); await sleep(500);
  await page.locator('.cm-content').first().click({ force: true }).catch(() => {}); await page.keyboard.type('ZZ'); await sleep(400);
  console.log('4 hint after body typing:', await hint(), 'body:', JSON.stringify(await page.locator('.cm-content').first().innerText())); await shot('4-body-hint');
  await page.evaluate(() => { (window as any).__copied = 0; document.addEventListener('copy', () => { (window as any).__copied++; }, true); }); await page.keyboard.press('Meta+a'); await page.keyboard.press('Meta+c'); await sleep(200);
  const sel = await page.evaluate(() => String(window.getSelection()).length);
  const clip = 'n/a';
  console.log('4 copy events', await page.evaluate(() => (window as any).__copied), 'Cmd+A selection len', sel, 'clipboard:', JSON.stringify(clip).slice(0, 60));
  // 5 viewer dirty dot
  console.log('5 dirty dots (viewer):', await page.locator('[aria-label="Unsaved changes"]').count()); await shot('5-viewer-tabs');
  await browser.close();
})();
