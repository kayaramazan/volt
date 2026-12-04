import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, clickIn } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape'); await sleep(300);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Folder access'); await sleep(1200);
  console.log((await dialogText(page)).split('\n').slice(8, 22).join(' | ')); console.log(await shot(page, 'a9-A-after-reset'));
  await browser.close();
  const b = await connect('B'); console.log('B locks', await evalp(b.page, `[...document.querySelectorAll('[aria-label*="read only"]')].length`)); await b.browser.close(); process.exit(0); })();
