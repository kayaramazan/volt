// F1-02: press Discard local changes on B via keyboard (Enter), accept the native confirm. tsx test-ui/f1-discard2.ts <theme>
import { connect, volt, sleep, psql, state, shotDir } from './f1-lib';
(async () => { const st = state(); const theme = process.argv[2] ?? 'light';
  const { page, browser } = await connect('B');
  page.on('dialog', (d) => { console.log('NATIVE DIALOG:', d.type(), JSON.stringify(d.message())); d.accept().catch(() => {}); });
  const btn = page.locator('button').filter({ hasText: /Discard local changes/i }).first();
  await btn.focus(); await page.screenshot({ path: shotDir('f1-02') + `/${theme}-discard-focused.png` });
  btn.press('Enter', { timeout: 5000 }).catch(() => {}); await sleep(3500);
  await page.screenshot({ path: shotDir('f1-02') + `/${theme}-discard-done.png` });
  const r: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] }); console.log('name:', r.v.name, 'dirty', r.v.dirty);
  console.log(JSON.stringify((await volt(page, 'sync:status') as any).v));
  const x0 = Number(psql("select xact_commit from pg_stat_database where datname='volt_test'")); await sleep(20000);
  console.log('pg commits in 20 s idle after discard (incl ~2 from psql):', Number(psql("select xact_commit from pg_stat_database where datname='volt_test'")) - x0);
  console.log(JSON.stringify((await volt(page, 'sync:status') as any).v));
  await browser.close(); })();
