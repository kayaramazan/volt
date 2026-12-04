import './guide-env';
import { gconnect, dark, sleep, body } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await dark(page); await sleep(800);
  console.log((await body(page)).slice(0,500)); await browser.close(); process.exit(0); })();
