import { connect, volt, sleep, state } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect('B');
  await page.evaluate(() => { (window as any).confirm = () => true; });
  console.log(await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => /Discard/.test(b.innerText)).map((b) => b.outerHTML.slice(0, 200))));
  await page.locator('button').filter({ hasText: /Discard local changes|Discarding/i }).first().evaluate((e: HTMLElement) => e.click());
  for (let i = 0; i < 5; i++) { await sleep(1000); const g: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] }); console.log(i, g.v.name, g.v.dirty, await page.evaluate(() => document.body.innerText.match(/Discard[^\n]*|Could not[^\n]*/g))); }
  await browser.close(); })();
