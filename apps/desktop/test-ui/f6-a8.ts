// A: reset folder access to open (button + confirmation)
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, clickIn } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape'); await sleep(300);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Folder access'); await sleep(1200);
  await clickIn(page, '[role=dialog] button', 'Reset to open access'); await sleep(800);
  console.log((await dialogText(page)).split('\n').slice(8, 24).join(' | ')); console.log(await shot(page, 'a8-A-reset-confirm')); await clickIn(page, '[role=dialog] button', '^Remove$'); await sleep(2500); console.log((await dialogText(page)).split('\n').slice(8, 16).join(' | '));
  await browser.close(); process.exit(0); })();
