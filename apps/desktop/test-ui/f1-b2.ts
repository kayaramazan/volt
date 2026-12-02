import { connect, shotDir, sleep } from './f1-lib';
(async () => {
  const { page, browser } = await connect('B');
  await page.getByText('Get secret echo').first().evaluate((e: HTMLElement) => e.click()); await sleep(900);
  await page.screenshot({ path: shotDir('peek') + '/B-req.png' });
  console.log(await page.evaluate(() => [...document.querySelectorAll('input,textarea,button,select,[contenteditable]')].map((e: any) => `${e.tagName}${e.type ? ':' + e.type : ''}[${(e.getAttribute('aria-label') || e.title || e.placeholder || e.innerText || '').slice(0, 30)}]${e.disabled ? ' DIS' : ''}${e.readOnly ? ' RO' : ''}${e.getAttribute('contenteditable') ? ' CE=' + e.getAttribute('contenteditable') : ''}`).join('\n')));
  await browser.close();
})();
