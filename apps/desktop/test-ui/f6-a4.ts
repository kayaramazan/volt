// Owner (A) restricts "Payments" to nobody-but-owner (arg: who can edit = none|B). Editor (B) then inspects.
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, PRESS } from './f6-lib';
(async () => { const { page, browser } = await connect('A');
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Folder access'); await sleep(1200);
  await evalp(page, `(${PRESS})(document.querySelector('[role=dialog] [role=combobox]'))`); await sleep(400);
  await page.getByRole('option', { name: /Only these/ }).click({ force: true }); await sleep(600);
  // all members "Can view" => owner-only
  await page.getByRole('button', { name: 'Save' }).click(); await sleep(2000);
  console.log(await dialogText(page)); console.log(await shot(page, 'a4-A-saved'));
  await page.keyboard.press('Escape'); await sleep(500);
  await evalp(page, `window.volt && 0`);
  await browser.close();
  const b = await connect('B'); await sleep(4000);
  console.log('B tree:', await evalp(b.page, `[...document.querySelectorAll('[aria-label*="read only"]')].map(e=>e.getAttribute('aria-label'))`));
  console.log(await shot(b.page, 'a4-B-tree'));
  await b.browser.close(); process.exit(0); })();
