import { connect, sleep } from './f1-lib';
(async () => { const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  console.log(await page.evaluate(() => [...document.querySelectorAll('[draggable=true]')].map((e: any) => e.tagName + ':' + e.innerText.slice(0, 30).replace(/\n/g, ' ') + ':' + e.className.slice(0, 40)).join('\n')));
  console.log(await page.evaluate(() => [...document.querySelectorAll('[aria-label="More actions"]')].map((e: any) => e.closest('[draggable]')?.innerText.slice(0,20) + '|' + e.parentElement?.innerText.slice(0,20)).join('\n')));
  await browser.close(); })();
