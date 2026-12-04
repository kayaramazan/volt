import './f6-lib';
import { connect, shot, sleep, clickIn, dialogText } from './f6-lib';
(async () => { const { page, browser } = await connect('B');
  await clickIn(page, 'button', '^Review$'); await sleep(1000); console.log(await dialogText(page)); console.log(await shot(page, 'a7-B-review'));
  await browser.close(); process.exit(0); })();
