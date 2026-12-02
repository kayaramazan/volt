// F1-06: Continue offline path on A after expiry; then sign in again. tsx test-ui/f1-06b.ts <theme> <stage: offline|relogin>
import { realClick, connect, shotDir, sleep, volt, state } from './f1-lib';
(async () => { const st = state(); const theme = process.argv[2] ?? 'light'; const stage = process.argv[3] ?? 'offline'; const dir = shotDir('f1-06');
  const { page, browser } = await connect('A'); await page.evaluate('window.__name = (f) => f');
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  if (stage === 'offline') {
    await page.getByText('Continue offline').first().evaluate((e: HTMLElement) => e.click()); await sleep(1500); await shot('continue-offline');
    console.log('text:', (await page.evaluate(() => document.body.innerText)).slice(0, 600).replace(/\n/g, ' | '));
    console.log('workspaces:', JSON.stringify((await volt(page, 'workspace:list') as any).v).slice(0, 400));
    console.log('auth', JSON.stringify((await volt(page, 'auth:status') as any).v), 'sync', JSON.stringify((await volt(page, 'sync:status') as any).v).slice(0, 120));
  } else {
    const r = await volt(page, 'auth:login', { email: st.A.email, password: st.pw }); console.log('relogin', JSON.stringify(r)); await sleep(3000); await page.reload(); await sleep(1500); await shot('relogin');
    console.log('auth', JSON.stringify((await volt(page, 'auth:status') as any).v));
  }
  await browser.close(); })();
