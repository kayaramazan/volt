import { connect, volt, sleep, psql } from './f1-lib';
(async () => { const { page, browser } = await connect('B'); const x0 = Number(psql("select xact_commit from pg_stat_database where datname='volt_test'")); 
 console.log(JSON.stringify((await volt(page, 'sync:status') as any).v)); await sleep(20000);
 console.log('pg commits in 20 s (psql itself adds ~2):', Number(psql("select xact_commit from pg_stat_database where datname='volt_test'")) - x0, JSON.stringify((await volt(page, 'sync:status') as any).v)); await page.screenshot({ path: '/private/tmp/claude-501/-Users-ramazan-kaya-Downloads-volt/ef94fb9a-09e5-4535-817c-e19fba7ebef2/scratchpad/shots/f1-02/light-after-discard2.png' }); await browser.close(); })();
