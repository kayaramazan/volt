import './guide-env';
import { gconnect, snap, sleep, mask, openChain, pan } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await openChain(page);
  await pan(page, 30, 0); await sleep(600);
  await mask(page); await snap(page, 'chains-1-dark');
  await browser.close(); process.exit(0); })();
