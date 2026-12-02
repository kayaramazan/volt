// F1-06 session expiry on A. tsx test-ui/f1-06.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep, volt, state, psql } from './f1-lib';
(async () => { const st = state(); const theme = (process.argv[2] ?? 'light') as any; const dir = shotDir('f1-06');
  const { page, browser } = await connect('A'); await setTheme(page, theme); await page.evaluate('window.__name = (f) => f');
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  console.log('before', JSON.stringify((await volt(page, 'auth:status') as any).v)); await shot('before');
  console.log('sessions deleted:', psql(`delete from sessions where user_id='${st.A.id}' returning 1`).trim().split('\n').length);
  await volt(page, 'sync:force', { workspaceId: st.ws.id });
  for (let i = 0; i < 5; i++) { await sleep(1500); console.log(i, JSON.stringify((await volt(page, 'auth:status') as any).v), JSON.stringify((await volt(page, 'sync:status') as any).v).slice(0, 160)); }
  await shot('after-sync');
  console.log('page text:', (await page.evaluate(() => document.body.innerText)).slice(0, 500).replace(/\n/g, ' | '));
  await browser.close(); })();
