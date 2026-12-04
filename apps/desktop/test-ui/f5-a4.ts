import './f5-lib';
import { connect, clickIn, shot, sleep, evalp, dialogText, btns } from './f5-lib';
(async () => { const { page, browser } = await connect('B');
  console.log((await btns(page)).filter((b) => /Notif/i.test(b)));
  console.log(await shot(page, 'a4-B-badge'));
  await evalp(page, `document.querySelector('button[aria-label^=Notifications]').click()`); await sleep(1200);
  console.log(await dialogText(page)); console.log(await evalp(page, `[...document.querySelectorAll('[role=dialog] button')].map(b=>(b.getAttribute('aria-label')||b.innerText).trim())`));
  console.log(await shot(page, 'a4-B-notifs')); await browser.close(); process.exit(0); })();
