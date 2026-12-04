import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, clickIn } from './f6-lib';
(async () => { const w = (process.argv[2] ?? 'A') as 'A'; const { page, browser } = await connect(w);
  await page.keyboard.press('Escape'); await sleep(300);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Documentation'); await sleep(1500);
  console.log(await dialogText(page)); console.log(await shot(page, `b1-${w}-docs`));
  await browser.close(); process.exit(0); })();
