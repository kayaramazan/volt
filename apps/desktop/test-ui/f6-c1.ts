// Copy link on a request and a folder (A); toast + clipboard
import './f6-lib';
import { execSync } from 'node:child_process';
import { connect, shot, sleep, evalp, rowMenu, clickMenu } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape'); await sleep(300);
  for (const [label, tag] of [['Get invoice', 'req'], ['Payments', 'folder']]) {
    console.log(label, await rowMenu(page, label)); console.log(await clickMenu(page, 'Copy link')); await sleep(500);
    console.log('toast:', await evalp(page, `[...document.querySelectorAll('[role=status],[data-sonner-toast],[aria-live]')].map(e=>e.innerText).filter(Boolean).join('|')`));
    console.log(await shot(page, `c1-A-copy-${tag}`)); console.log('CLIP', execSync('pbpaste').toString()); await sleep(1500); }
  await browser.close(); process.exit(0); })();
