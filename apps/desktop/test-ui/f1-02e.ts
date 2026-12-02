// F1-02 sidebar menus, send, history, env editor, chain on B. tsx test-ui/f1-02e.ts <theme> <part: side|send|env|chain>
import { realClick, connect, setTheme, shotDir, sleep, volt, state } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark'; const part = process.argv[3] ?? 'side';
const dir = shotDir('f1-02');
(async () => {
  const st = state();
  const { page, browser } = await connect('B');
  await page.evaluate('window.__name = (f) => f');
  await setTheme(page, theme);
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const ctx = async (loc: any) => { await loc.first().evaluate((e0: HTMLElement) => { const e = (e0.closest('[draggable],button') as HTMLElement) ?? e0; const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + 5, button: 2 })); }); await sleep(400); };
  const menu = () => page.locator('[role=menu] [role=menuitem], [role=menuitem]').allInnerTexts();
  if (part === 'side') {
    await ctx(page.getByText('Post json')); console.log('request ctx menu:', await menu()); await shot('sidebar-request-menu'); await page.keyboard.press('Escape');
    await ctx(page.getByText('Echo API').nth(1)); console.log('collection ctx menu:', await menu()); await shot('sidebar-collection-menu'); await page.keyboard.press('Escape');
    // More actions button
    await realClick(page, page.locator('button[aria-label="More actions"], button[title="More actions"]').nth(1)); await sleep(400);
    console.log('More actions menu:', await menu()); await shot('sidebar-more-actions'); await page.keyboard.press('Escape');
    console.log('draggable elements:', await page.evaluate(() => [...document.querySelectorAll('[draggable=true]')].length));
    console.log('sidebar + buttons:', await page.evaluate(() => [...document.querySelectorAll('aside button, nav button')].map((e: any) => e.title || e.getAttribute('aria-label') || e.innerText).filter((t) => /new|add|import|\+/i.test(t))));
    // F2 / Delete on selected request
    await page.getByText('Post json').first().evaluate((e: HTMLElement) => e.click()); await sleep(300);
    await page.keyboard.press('F2'); await sleep(300); console.log('after F2: inputs in sidebar', await page.evaluate(() => document.querySelectorAll('aside input:not([placeholder^=Search])').length));
    await page.keyboard.press('Delete'); await sleep(300); console.log('requests still', (await page.getByText('Post json').count()));
    await shot('sidebar-after-f2-delete');
  }
  if (part === 'send') {
    await volt(page, 'env:setActive', { workspaceId: st.ws.id, environmentId: st.seed.env }); await page.reload(); await sleep(1500); await page.keyboard.press('Escape');
    await page.getByText('Plain ping').first().evaluate((e: HTMLElement) => e.click()); await sleep(500);
    await realClick(page, page.locator('button').filter({ hasText: /^Send/ })); await sleep(2000);
    await shot('send-response');
    console.log('response text:', (await page.evaluate(() => document.body.innerText)).match(/200[^\n]*|ECONN[^\n]*|Error[^\n]*/)?.[0]);
    await realClick(page, page.locator('button').filter({ hasText: /^History$/ })); await sleep(600); await shot('history');
    console.log('history rows:', (await volt(page, 'history:list', { workspaceId: st.ws.id }) as any).v?.length ?? (await volt(page, 'history:list', { workspaceId: st.ws.id })));
  }
  await browser.close();
})();
