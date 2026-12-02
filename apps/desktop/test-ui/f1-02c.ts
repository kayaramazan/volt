// Does a viewer mutate the local request through enabled Select/checkbox controls? tsx test-ui/f1-02c.ts
import { realClick, connect, shotDir, sleep, volt, state } from './f1-lib';
(async () => {
  const st = state(); const id = st.seed.reqs[1];
  const { page, browser } = await connect('B');
  const get = async () => { const r: any = await volt(page, 'apiRequest:get', { id }); return JSON.stringify({ auth: r.v.auth, body: r.v.body.type, dirty: r.v.dirty }); };
  console.log('before', await get());
  const tabs = async (t: string) => { await realClick(page, page.locator('button').filter({ hasText: new RegExp('^' + t) })); await sleep(500); };
  await page.getByText('Post json').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
  await tabs('Auth');
  await realClick(page, page.locator('button[role=combobox]').filter({ hasText: 'No auth' })); await sleep(500);
  await page.screenshot({ path: shotDir('f1-02') + '/light-auth-select-open.png' });
  console.log('options', await page.locator('[role=option]').allInnerTexts());
  await realClick(page, page.locator('[role=option]').filter({ hasText: /Bearer/ })); await sleep(800);
  console.log('after auth change', await get());
  await page.screenshot({ path: shotDir('f1-02') + '/light-auth-changed.png' });
  console.log('hint text now:', await page.locator('text=/View-only workspace/').allInnerTexts());
  await browser.close();
})();
