import { connect } from './f1-lib';
(async () => { const { page, browser } = await connect('B');
  page.on('dialog', (d) => { d.accept().catch((e) => console.log('accept err', String(e).slice(0,80))); });
  console.log('confirm returned', await page.evaluate(() => confirm('probe')));
  await browser.close(); })();
