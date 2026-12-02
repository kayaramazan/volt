import { connect, shot, sleep, type Who } from './f2-lib';
(async () => { const { page, browser } = await connect((process.argv[2] ?? 'A') as Who);
  console.log(await page.evaluate(() => ({ overlays: [...document.querySelectorAll('[data-state]')].filter((e) => /fixed inset-0/.test(e.className)).map((e) => e.getAttribute('data-state')), dialogs: document.querySelectorAll('[role=dialog]').length, title: [...document.querySelectorAll('[role=dialog] h2')].map((e) => e.textContent) })));
  console.log(await shot(page, 'state')); await browser.close(); })();
