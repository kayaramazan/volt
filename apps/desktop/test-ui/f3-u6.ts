import { start, connect, sleep, shot, text, click, setTheme } from './f3-lib';
(async () => { await start('U', {}); await sleep(5000); const { page: p, browser } = await connect('U');
  const strip = async () => (await text(p)).match(/[^\n]*older chains[^\n]*/g);
  console.log('panel open at launch?', await p.locator('.react-flow__pane').count(), 'strip before:', await strip());
  if (!(await p.locator('.react-flow__pane').count())) await click(p, 'button[title="Request chain board"]'); await sleep(1200); console.log('1st open:', await strip()); await shot(p, 'u-migfail-strip-light');
  await click(p, 'button[title="Request chain board"]'); await sleep(500); await click(p, 'button[title="Request chain board"]'); await sleep(1000); console.log('2nd open:', await strip());
  await setTheme(p, 'dark'); console.log('after reload panel open?', await p.locator('.react-flow__pane').count(), await strip()); await shot(p, 'u-migfail-strip-dark');
  await browser.close(); process.exit(0); })();
