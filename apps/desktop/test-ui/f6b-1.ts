import './f6b-env';
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, text } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await sleep(1000);
  console.log(await rowMenu(page, 'Payments'));
  await clickMenu(page, 'Fork'); await sleep(1500);
  console.log('DLG', await dialogText(page)); console.log(await shot(page, 'f6b-1-forkdialog'));
  await browser.close(); process.exit(0); })();
