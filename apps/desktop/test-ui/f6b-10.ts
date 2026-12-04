import './f6b-lib';
import fs from 'node:fs';
import { connect, shot, sleep, evalp, dialogText, clickIn, volt, SCRATCH, openMerge, review, dlgBtns, PRESS } from './f6b-lib';
(async () => { const { page, browser } = await connect('A'); const ids = JSON.parse(fs.readFileSync(`${SCRATCH}/f6b-ids.json`, 'utf8'));
  await openMerge(page);
  await evalp(page, `(${PRESS})(document.querySelector('[role=dialog] [role=combobox]'))`); await sleep(400);
  console.log('opts', await evalp(page, `[...document.querySelectorAll('[role=option]')].map(o=>o.innerText)`));
  await page.getByRole('option', { name: /Send my changes|Push|original/i }).last().click({ force: true }); await sleep(800);
  await review(page); console.log('PREVIEW', await dialogText(page)); console.log(await shot(page, 'f6b-10-push-preview'));
  // stale: edit the fork after preview
  await volt(page, 'apiRequest:update', { id: ids.fr1, name: 'Get invoice' , description: 'FORK desc 2' }); await sleep(500);
  await clickIn(page, '[role=dialog] button', '^Merge$'); await sleep(800);
  console.log('after merge click', await dialogText(page).then((t) => t.slice(-200))); console.log(await dlgBtns(page));
  console.log(await shot(page, 'f6b-10-stale-1'));
  await clickIn(page, '[role=dialog] button', '^Merge$'); await sleep(4000);
  console.log('after confirm', await dialogText(page).then((t) => t.slice(-300))); console.log(await dlgBtns(page)); console.log(await shot(page, 'f6b-10-stale-2'));
  await browser.close(); process.exit(0); })();
