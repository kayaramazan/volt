import './f5-lib';
import { connect, clickIn, shot, sleep, evalp, dialogText } from './f5-lib';
(async () => { const { page, browser } = await connect('A');
  await clickIn(page, 'button', '^Comments'); await sleep(1200);
  console.log(await dialogText(page));
  console.log(await evalp(page, `[...document.querySelectorAll('[role=dialog] textarea, [role=dialog] [contenteditable], [role=dialog] input')].map(e=>e.tagName+':'+(e.placeholder||e.getAttribute('aria-label')))`));
  console.log(await evalp(page, `[...document.querySelectorAll('[role=dialog] button')].map(b=>(b.getAttribute('aria-label')||b.innerText).trim())`));
  console.log(await shot(page, 'a2-A-empty')); await browser.close(); process.exit(0); })();
