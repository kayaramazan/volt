// F1-02 write attempts, sidebar menu, send, history on B. tsx test-ui/f1-02d.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep, volt, state } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark';
const dir = shotDir('f1-02');
(async () => {
  const st = state(); const id = st.seed.reqs[1];
  const { page, browser } = await connect('B');
  await setTheme(page, theme);
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const hint = () => page.locator('text=/View-only workspace/').allInnerTexts();
  const toasts = () => page.evaluate(() => [...document.querySelectorAll('[role=status],[class*=toast],[data-sonner-toast],[class*=Toaster] > *')].map((e: any) => e.innerText).filter(Boolean));
  await page.getByText('Post json').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
  console.log('initial hint', await hint());
  // dismiss
  await realClick(page, page.locator('button[aria-label=Dismiss], button:has-text("Dismiss")').first()).catch(() => {});
  await page.locator('button').filter({ hasText: /^Dismiss$/ }).first().evaluate((e: HTMLElement) => e.click()).catch(() => {});
  await sleep(400); console.log('after dismiss hint', await hint()); await shot('hint-dismissed');
  // write attempt: type in URL
  const url = page.locator('input[placeholder^="https://api"]').first();
  await url.focus(); await page.keyboard.type('abc'); await sleep(400);
  console.log('after typing in URL: hint', await hint(), 'url value', await url.inputValue(), 'focus kept', await url.evaluate((e) => e === document.activeElement));
  await shot('write-attempt-typing');
  // dismiss, then Cmd+S
  await page.locator('button').filter({ hasText: /^Dismiss$/ }).first().evaluate((e: HTMLElement) => e.click()).catch(() => {});
  await sleep(300);
  await page.keyboard.press('Meta+s'); await sleep(400);
  console.log('after Cmd+S: hint', await hint(), 'toasts', await toasts());
  await shot('write-attempt-cmds');
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Meta+s'); await page.keyboard.type('x'); }
  await sleep(400);
  console.log('after repeated attempts: hint count', (await hint()).length, 'toasts', await toasts());
  const r: any = await volt(page, 'apiRequest:get', { id }); console.log('request unchanged:', r.v.url === '{{host}}/post', r.v.dirty);
  console.log('sync pending', JSON.stringify((await volt(page, 'sync:status') as any).v));
  await browser.close();
})();
