// plan-gated states on A (owner): Access tab, Documentation, bell
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, btns } from './f6-lib';
(async () => { const tag = process.argv[2]; const { page, browser } = await connect('A'); await page.keyboard.press('Escape'); await page.reload(); await sleep(5000);
  console.log('bell/btns:', (await btns(page)).filter((b) => /notif|bell/i.test(b)));
  console.log(await rowMenu(page, 'Payments')); await clickMenu(page, 'Folder access'); await sleep(1200); console.log('ACCESS>', (await dialogText(page)).split('\n').slice(6).join(' | ')); console.log(await shot(page, `d1-${tag}-access`)); await page.keyboard.press('Escape'); await sleep(500);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Documentation'); await sleep(1200); console.log('DOCS>', (await dialogText(page)).split('\n').slice(0, 14).join(' | ')); console.log(await shot(page, `d1-${tag}-docs`));
  await browser.close(); process.exit(0); })();
