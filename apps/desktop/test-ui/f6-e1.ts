// Phase 5 lows: self not in @mention list; own comment not counted as new
import './f6-lib';
import { connect, shot, sleep, evalp, clickIn, openReq, dialogText, btns } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape'); await sleep(300); await openReq(page);
  console.log('before', (await btns(page)).filter((b) => /comment/i.test(b)));
  await clickIn(page, 'button', 'Comments'); await sleep(1200);
  await evalp(page, `document.querySelector('[role=dialog] textarea').focus()`); await page.keyboard.type('hi @User'); await sleep(700);
  console.log('MENTIONS', await evalp(page, `[...document.querySelectorAll('[role=option]')].map(e=>e.innerText)`)); console.log(await shot(page, 'e1-A-mention-list'));
  await page.keyboard.press('Escape'); await page.keyboard.type(' own comment'); await page.keyboard.press('Control+Enter'); await sleep(2500);
  await page.keyboard.press('Escape'); await sleep(800);
  console.log('after', (await btns(page)).filter((b) => /comment/i.test(b))); console.log(await shot(page, 'e1-A-after-own'));
  await browser.close(); process.exit(0); })();
