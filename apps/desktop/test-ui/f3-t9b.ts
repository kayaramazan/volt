import { connect, sleep, shot, text, openChain, switchWs, setTheme } from './f3-lib';
(async () => { const c = await connect('C'); const p = c.page; await sleep(500);
  await p.locator('button').filter({ hasText: /Acme WS/ }).first().evaluate((e: any) => e.click()); await sleep(600); console.log('menu', (await p.locator('[role=menu], [role=listbox]').allInnerTexts()).join('|').slice(0, 200)); await shot(p, 'ws-menu');
  await p.getByText('Empty WS').first().evaluate((e: any) => e.click()); await sleep(1500);
  await openChain(p); await sleep(800); const t = await text(p); console.log('empty viewer:', /No chains in this workspace yet\./.test(t), 'toolbar Run?', /Run chain/.test(t), 'New chain?', /New chain/.test(t));
  console.log(t.slice(0, 400)); await shot(p, 't9-C-empty-light'); await setTheme(p, 'dark'); await openChain(p); await sleep(500); await shot(p, 't9-C-empty-dark');
  await c.browser.close(); })();
