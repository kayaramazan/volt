import './f5-lib';
import { connect, clickIn, shot, sleep, evalp, dialogText } from './f5-lib';
const dlgBtns = (p: any) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].map(b=>(b.getAttribute('aria-label')||b.innerText).trim())`);
const clickD = (p: any, re: string) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>/${re}/.test(b.getAttribute('aria-label')||b.innerText))?.click()`);
(async () => { const { page, browser } = await connect('B');
  await clickD(page, 'Replace with'); await sleep(400);
  console.log('TA after replace:', await evalp(page, `document.querySelector('[role=dialog] textarea').value`));
  await page.keyboard.press('Control+Enter'); await sleep(1500);
  console.log('POSTED:', (await dialogText(page)).replace(/\n/g, ' | ')); console.log(await dlgBtns(page)); console.log(await shot(page, 'a7-B-posted'));
  // send anyway
  await evalp(page, `document.querySelector('[role=dialog] textarea').focus()`);
  await page.keyboard.type('again sup3rS3cretToken99'); await page.keyboard.press('Control+Enter'); await sleep(1000);
  await clickD(page, 'Send anyway'); await sleep(1500);
  console.log('ANYWAY:', (await dialogText(page)).replace(/\n/g, ' | '));
  // edit own: click Edit on first of B's
  await clickD(page, '^Edit$'); await sleep(500); console.log('EDIT mode btns', await dlgBtns(page)); console.log(await shot(page, 'a7-B-edit-mode'));
  await browser.close(); process.exit(0); })();
