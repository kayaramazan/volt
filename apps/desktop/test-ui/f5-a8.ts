import './f5-lib';
import { connect, clickIn, shot, sleep, evalp, dialogText } from './f5-lib';
const dlgBtns = (p: any) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].map(b=>(b.getAttribute('aria-label')||b.innerText).trim())`);
const clickD = (p: any, re: string) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>/${re}/.test(b.getAttribute('aria-label')||b.innerText))?.click()`);
(async () => {
  const b = await connect('B'); await clickD(b.page, '^Cancel$'); await sleep(200);
  // B edits own first comment and saves
  await clickD(b.page, '^Edit$'); await sleep(300); await b.page.keyboard.press('End'); await b.page.keyboard.type(' edited'); await clickD(b.page, '^Save$'); await sleep(1200);
  console.log('B after edit:', (await dialogText(b.page)).replace(/\n/g, ' | ')); await shot(b.page, 'a8-B-edited');
  // delete flow
  await clickD(b.page, '^Delete$'); await sleep(500); console.log('B delete click ->', await dlgBtns(b.page), (await dialogText(b.page)).replace(/\n/g, ' | ').slice(0, 400)); await shot(b.page, 'a8-B-delete-confirm');
  await b.browser.close();
  const a = await connect('A'); await clickD(a.page, 'Close'); await sleep(200); await clickIn(a.page, 'button', '^Comments'); await sleep(1500);
  console.log('A sees:', (await dialogText(a.page)).replace(/\n/g, ' | ')); console.log('A btns', await dlgBtns(a.page)); await shot(a.page, 'a8-A-sees-B');
  await a.browser.close();
  const c = await connect('C'); await clickIn(c.page, 'button', '^Comments'); await sleep(1500);
  console.log('C sees:', (await dialogText(c.page)).replace(/\n/g, ' | ')); console.log('C btns', await dlgBtns(c.page));
  await evalp(c.page, `document.querySelector('[role=dialog] textarea').focus()`); await c.page.keyboard.type('viewer says hi @User A'); await sleep(400); await c.page.keyboard.press('Escape'); await c.page.keyboard.press('Control+Enter'); await sleep(1500);
  console.log('C after:', (await dialogText(c.page)).replace(/\n/g, ' | ')); await shot(c.page, 'a8-C-viewer-comment');
  await c.browser.close(); process.exit(0); })();
