import { connect, sleep } from './f2-lib';
import { execSync } from 'node:child_process';
(async () => { const { page, browser } = await connect('A');
  execSync('printf SENTINEL | pbcopy'); await page.getByRole('button', { name: /Copy invite link/ }).first().click(); await sleep(300);
  console.log('pbpaste:', execSync('pbpaste').toString()); await browser.close(); })();
