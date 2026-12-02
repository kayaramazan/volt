// F1-02 detail probes on B (viewer). tsx test-ui/f1-02b.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark';
const dir = shotDir('f1-02');
(async () => {
  const { page, browser } = await connect('B');
  await setTheme(page, theme);
  await page.evaluate('window.__name = (f) => f');
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const probe = (label: string) => page.evaluate((l) => {
    const q = (s: string) => [...document.querySelectorAll(s)] as any[];
    const r: any = { label: l };
    r.selects = q('select, button[role=combobox], button[aria-haspopup]').map((e) => `${(e.innerText || e.getAttribute('aria-label') || '').slice(0, 15)}:${e.disabled ? 'DIS' : 'enabled'}`);
    r.cm = q('.cm-content').map((e) => `ce=${e.getAttribute('contenteditable')} ro=${e.getAttribute('aria-readonly')}`);
    r.inputs = q('main input, main textarea, [class*=editor] input').map((e) => `${e.placeholder || e.type}:${e.readOnly ? 'RO' : e.disabled ? 'DIS' : 'RW'}`);
    r.btns = q('main button').filter((e) => /beautify|add|delete|remove|save|format/i.test(e.innerText + e.title + (e.getAttribute('aria-label') || ''))).map((e) => `${e.innerText || e.title}:${e.disabled ? 'DIS' : 'enabled'}`);
    return r;
  }, label);
  const tabs = async (t: string) => { await realClick(page, page.locator('button').filter({ hasText: new RegExp('^' + t) })); await sleep(500); };
  const clickReq = async (n: string) => { await page.getByText(n).first().evaluate((e: HTMLElement) => e.click()); await sleep(700); };
  await clickReq('Post json');
  for (const t of ['Params', 'Headers', 'Body', 'Auth', 'Scripts', 'Settings']) { await tabs(t); console.log(JSON.stringify(await probe(t))); }
  // Body editing attempt
  await tabs('Body');
  const before = await page.locator('.cm-content').first().innerText();
  await page.locator('.cm-content').first().click({ force: true }).catch(() => {});
  await page.keyboard.type('ZZZ'); await sleep(300);
  const after = await page.locator('.cm-content').first().innerText();
  console.log('body edit changed:', before !== after, JSON.stringify(after));
  await shot('body-type-attempt');
  // copy test: select all in cm and check selection non-empty
  await page.keyboard.press('Meta+a'); const sel = await page.evaluate(() => String(window.getSelection())); console.log('selection len in body after Cmd+A:', sel.length);
  await tabs('Scripts'); await shot('tab-scripts-real');
  await tabs('Headers'); await shot('tab-headers-real');
  await tabs('Params'); await shot('tab-params-real');
  await browser.close();
})();
