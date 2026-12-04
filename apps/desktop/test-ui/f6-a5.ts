// B: open request in locked folder, check hint, edit attempt; folder menu; edit of folder
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, openReq } from './f6-lib';
(async () => { const { page, browser } = await connect('B');
  await openReq(page); await sleep(500);
  console.log('HINT', await evalp(page, `/can view this folder but not edit/i.test(document.body.innerText)`));
  console.log(await evalp(page, `[...document.querySelectorAll('input,textarea,[contenteditable=true]')].slice(0,8).map(e=>[e.tagName,e.placeholder||'',e.disabled,e.readOnly])`));
  console.log(await shot(page, 'a5-B-request-locked'));
  console.log('menu', await rowMenu(page, 'Payments')); console.log(await shot(page, 'a5-B-folder-menu'));
  await clickMenu(page, 'Folder access'); await sleep(1200); console.log(await dialogText(page)); console.log(await shot(page, 'a5-B-access-ro'));
  await browser.close(); process.exit(0); })();
