import './f6b-env';
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, clickIn } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await sleep(300);
  await clickIn(page, '[role=dialog] button', '^Get invoice'); await sleep(2500);
  console.log('EXP', await dialogText(page)); console.log(await shot(page, 'f6b-6-conflict-expanded'));
  console.log('ctrls', await evalp(page, `[...document.querySelectorAll('[role=dialog] button, [role=dialog] input, [role=dialog] [role=radio]')].map(b=>b.tagName+':'+(b.innerText||b.getAttribute('aria-label')||b.value||'').trim().slice(0,40)+(b.disabled?'(disabled)':''))`));
  await browser.close(); process.exit(0); })();
