import { connect, shot, sleep, type Who } from './f2-lib';
(async () => { const { page, browser } = await connect((process.argv[2] ?? 'A') as Who);
  console.log(await page.evaluate(() => ({ bodyPE: document.body.style.pointerEvents, dialogs: document.querySelectorAll('[role=dialog]').length, overlay: document.querySelectorAll('.fixed.inset-0').length, popper: document.querySelectorAll('[data-radix-popper-content-wrapper]').length })));
  await browser.close(); })();
