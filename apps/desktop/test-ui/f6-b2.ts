import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, clickIn } from './f6-lib';
(async () => { const { page, browser } = await connect('A');
  console.log('inert', await evalp(page, `({img:document.querySelectorAll('[role=dialog] img').length, script:document.querySelectorAll('[role=dialog] script').length, js:[...document.querySelectorAll('[role=dialog] a')].filter(a=>/^javascript/i.test(a.getAttribute('href')||'')).length, onerr:document.querySelectorAll('[role=dialog] [onerror],[role=dialog] [onclick]').length})`));
  console.log(await shot(page, 'b2-A-xss-preview'));
  await clickIn(page, '[role=dialog] button', 'Preview and publish'); await sleep(2500);
  console.log(await dialogText(page)); console.log(await shot(page, 'b2-A-publish-preview'));
  await browser.close(); process.exit(0); })();
