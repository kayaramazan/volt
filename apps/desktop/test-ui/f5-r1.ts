import './f5-lib';
import { connect, volt, shot, sleep, evalp, dialogText, openPanelFromLine, clickIn } from './f5-lib';
import fs from 'node:fs';
(async () => { const sd = JSON.parse(fs.readFileSync(process.env.F2_SCRATCH + '/seed.json', 'utf8'));
  const B = await connect('B'); const p = B.page; await evalp(p, `document.querySelector('[role=dialog] button[aria-label=Close]')?.click()`);
  // make an edit so there is a history to restore
  await volt(p, 'apiRequest:update', { id: sd.req, url: 'https://api.example.com/invoices/2' }); await volt(p, 'sync:force', {}); await sleep(3000);
  await openPanelFromLine(p); console.log((await dialogText(p)).replace(/\n/g, ' | ').slice(0, 500));
  // expand a non-top row and click Restore
  await evalp(p, `[...document.querySelectorAll('[role=dialog] li > button')].slice(-1)[0].click()`); await sleep(500);
  console.log(await evalp(p, `[...document.querySelectorAll('[role=dialog] button')].map(b=>b.innerText.trim())`));
  await clickIn(p, '[role=dialog] button', '^Restore'); await sleep(500);
  await clickIn(p, '[role=dialog] button', '^Restore'); await sleep(900);
  console.log('toast:', await evalp(p, `JSON.stringify([...document.querySelectorAll('[role=status],[role=alert],[data-toast],[class*=toast]')].map(e=>({t:e.innerText,z:getComputedStyle(e).zIndex,r:JSON.stringify(e.getBoundingClientRect())})))`));
  console.log(await shot(p, 'r1-B-restore-toast')); await B.browser.close(); process.exit(0); })();
