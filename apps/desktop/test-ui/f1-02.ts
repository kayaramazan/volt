// F1-02 viewer mode checks on app B. tsx test-ui/f1-02.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark';
const dir = shotDir('f1-02');
(async () => {
  const { page, browser } = await connect('B');
  await setTheme(page, theme);
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const dump = () => page.evaluate(() => [...document.querySelectorAll('main input, main textarea, main button, [contenteditable], .cm-content, .monaco-editor')].map((e: any) => `${e.tagName}${e.type ? ':' + e.type : ''}[${(e.getAttribute('aria-label') || e.title || e.placeholder || e.innerText || e.className.toString().slice(0,20)).slice(0, 25).replace(/\n/g,' ')}]${e.disabled ? ' DIS' : ''}${e.readOnly ? ' RO' : ''}${e.getAttribute('contenteditable') ? ' CE=' + e.getAttribute('contenteditable') : ''}`).join(' | '));
  await page.getByText('Post json').first().evaluate((e: HTMLElement) => e.click()); await sleep(700);
  await shot('request-open');
  for (const tab of ['Params', 'Headers', 'Body', 'Auth', 'Scripts', 'Settings']) {
    await realClick(page, page.locator('button').filter({ hasText: new RegExp('^' + tab) })); await sleep(500);
    await shot('tab-' + tab.toLowerCase());
    console.log(tab, await dump());
  }
  await browser.close();
})();
