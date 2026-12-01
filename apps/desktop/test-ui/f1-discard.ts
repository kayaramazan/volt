// F1-02: the discard action on B. tsx test-ui/f1-discard.ts <theme> <stage: show|discard>
import { realClick, connect, setTheme, shotDir, sleep, volt, state, psql } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as any; const stage = process.argv[3] ?? 'show';
(async () => {
  const st = state(); const dir = shotDir('f1-02');
  const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  page.on('dialog', async (d) => { console.log('NATIVE DIALOG:', d.type(), JSON.stringify(d.message())); await d.accept(); });
  if (stage === 'show') { await setTheme(page, theme); }
  const shot = async (n: string) => { const p = `${dir}/${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  await sleep(500);
  const txt = await page.evaluate(() => document.body.innerText);
  console.log('mentions discard:', /Discard local changes/i.test(txt), '|', txt.match(/[^\n]*(unsynced|not saved|Discard)[^\n]*/gi));
  await shot('demoted-' + stage);
  if (stage === 'discard') {
    const x0 = psql('select xact_commit from pg_stat_database where datname=\'volt_test\'').trim();
    const btn = page.locator('button').filter({ hasText: /Discard local changes/i });
    console.log('discard button count', await btn.count(), 'focusable via Tab/Enter test next');
    await btn.first().focus(); await page.keyboard.press('Enter'); await sleep(2500);
    await shot('after-discard');
    console.log('sync', JSON.stringify((await volt(page, 'sync:status') as any).v));
    const r: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] }); console.log('request name now:', r.v.name);
    await sleep(15000);
    const x1 = psql('select xact_commit from pg_stat_database where datname=\'volt_test\'').trim();
    console.log('pg xact_commit during 15 s idle after discard (includes my 2 psql calls):', Number(x1) - Number(x0));
    console.log('sync', JSON.stringify((await volt(page, 'sync:status') as any).v));
  }
  await browser.close();
})();
