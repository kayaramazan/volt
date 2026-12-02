import { connect, volt, sleep, state } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect('B');
  page.on('console', (m) => console.log('console:', m.type(), m.text().slice(0, 200)));
  page.on('dialog', (d) => { console.log('dialog', d.message().slice(0, 40)); d.accept().catch(() => {}); });
  page.locator('button').filter({ hasText: /Discard local changes/i }).first().click({ timeout: 5000 }).catch((e) => console.log('click err', String(e).slice(0, 100)));
  for (let i = 0; i < 6; i++) { await sleep(1000); const g: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] }); console.log(i, g.v.name, g.v.dirty, 'toasts:', await page.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],li[data-sonner-toast]')].map((e: any) => e.innerText))); }
  await browser.close(); })();
