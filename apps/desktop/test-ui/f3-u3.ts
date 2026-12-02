import { connect, sleep, shot, text, click, clickText, openChain, setTheme } from './f3-lib';
(async () => { const { page: p, browser } = await connect('U');
  await p.getByText('U One', { exact: true }).first().evaluate((e: any) => e.click()); await sleep(800); await clickText(p, /^Send/); await sleep(2500);
  console.log('resolved:', (await text(p)).match(/"url":[^\n]*/g)); await shot(p, 'u-send-legacy-globals');
  await openChain(p); await sleep(800); console.log('chain name', await p.locator('button[aria-haspopup="dialog"]').first().innerText(), 'nodes', await p.locator('.react-flow__node').count());
  await p.locator('button[aria-haspopup="dialog"]').first().evaluate((e: any) => e.click()); await sleep(500); console.log('switcher:', (await p.locator('[role=dialog]').first().innerText()).replace(/\n+/g, ' | ')); await shot(p, 'u-switcher-legacy'); await p.keyboard.press('Escape'); await sleep(300);
  console.log('strips', await p.locator('[role=status]').allInnerTexts(), 'toasts?', (await text(p)).match(/[^\n]*(migrat|older chains)[^\n]*/g));
  // personal ws: creds warning absent
  await p.locator('.react-flow__node').first().evaluate((e: any) => e.click()); await sleep(600); await p.getByText(/^Headers/).first().evaluate((e: any) => e.click()); await sleep(300);
  await p.locator('input[placeholder="Header"]').first().fill('Authorization'); await p.locator('input[placeholder="Value"]').first().fill('Bearer abc123'); await sleep(900);
  console.log('personal warning:', (await text(p)).match(/[^\n]*(typed in here)[^\n]*/g)); await shot(p, 'u-personal-no-cred-warning');
  await browser.close(); process.exit(0); })();
