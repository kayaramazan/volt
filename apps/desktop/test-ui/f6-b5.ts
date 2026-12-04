// mode: update | unpublish | viewB
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, clickIn, rowMenu, clickMenu } from './f6-lib';
(async () => { const mode = process.argv[2]; const w = (mode === 'viewB' ? 'B' : 'A') as 'A';
  const { page, browser } = await connect(w); await page.keyboard.press('Escape'); await sleep(300);
  await rowMenu(page, 'Payments'); console.log(await clickMenu(page, 'Documentation')); await sleep(1500);
  if (mode === 'update') { await clickIn(page, '[role=dialog] button', '^Update page$'); await sleep(2500); }
  if (mode === 'unpublish') { await clickIn(page, '[role=dialog] button', '^Unpublish$'); await sleep(800); console.log((await dialogText(page)).split('\n').slice(0, 12).join(' | ')); console.log(await shot(page, 'b5-A-unpublish-confirm')); await clickIn(page, '[role=dialog] button', '^Unpublish$'); await sleep(2500); }
  console.log((await dialogText(page)).split('\n').slice(0, 16).join(' | ')); console.log(await shot(page, `b5-${mode}`));
  await browser.close(); process.exit(0); })();
