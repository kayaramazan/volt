// dark theme + narrow window + keyboard on Access tab and Docs (published)
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, rowMenu, clickMenu, clickIn, setTheme, PRESS } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.keyboard.press('Escape');
  await setTheme(page, 'dark');
  // restrict again for dark access view
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Folder access'); await sleep(1200);
  await evalp(page, `(${PRESS})(document.querySelector('[role=dialog] [role=combobox]'))`); await sleep(400); await page.getByRole('option', { name: /Only these/ }).click({ force: true }); await sleep(800);
  console.log(await shot(page, 'f1-dark-access'));
  // keyboard: tab order inside dialog
  const order: string[] = []; for (let i = 0; i < 10; i++) { await page.keyboard.press('Tab'); order.push(await evalp(page, `(document.activeElement.innerText||document.activeElement.getAttribute('aria-label')||document.activeElement.tagName).slice(0,25)`)); }
  console.log('TAB', order.join(' > ')); console.log('inDialog', await evalp(page, `!!document.activeElement.closest('[role=dialog]')`));
  await page.keyboard.press('Escape'); await sleep(500); console.log('dialog closed', !(await evalp(page, `!!document.querySelector('[role=dialog]')`)), 'focus after:', await evalp(page, `(document.activeElement.getAttribute('aria-label')||document.activeElement.innerText||document.activeElement.tagName).slice(0,30)`));
  // narrow
  await page.setViewportSize({ width: 640, height: 800 }); await sleep(500);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Folder access'); await sleep(1000); console.log(await shot(page, 'f1-narrow-access'));
  console.log('hscroll', await evalp(page, `document.documentElement.scrollWidth>window.innerWidth || (document.querySelector('[role=dialog]')?.scrollWidth > document.querySelector('[role=dialog]')?.clientWidth)`));
  await page.keyboard.press('Escape'); await sleep(400);
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Documentation'); await sleep(1000); await clickIn(page, '[role=dialog] button', 'Preview and publish'); await sleep(2000); console.log(await shot(page, 'f1-narrow-docs'));
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1400, height: 900 });
  await browser.close(); process.exit(0); })();
