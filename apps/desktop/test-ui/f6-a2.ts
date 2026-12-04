import './f6-lib';
import { connect, shot, sleep, evalp, dialogText } from './f6-lib';
import { rowMenu, clickMenu } from './f6-lib';
(async () => { const { page, browser } = await connect('A');
  console.log(await rowMenu(page, 'Payments')); console.log(await shot(page, 'a2-A-folder-menu'));
  console.log(await clickMenu(page, 'Folder access')); await sleep(1500);
  console.log(await dialogText(page)); console.log(await shot(page, 'a2-A-access-tab'));
  await browser.close(); process.exit(0); })();
