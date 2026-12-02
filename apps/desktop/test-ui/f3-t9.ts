// Viewer C checks on the Acme WS board
import { connect, st, api, sleep, shot, text, openChain, setTheme, dragNode, logMark, logSince, volt, click, clickText, dropRequest, seed, nodeCount } from './f3-lib';
(async () => { const s = st(), sd = seed(); const c = await connect('C'); const p = c.page; await openChain(p); await sleep(800);
  if (await p.locator('[role=dialog]').count()) { await p.keyboard.press('Escape'); await sleep(300); }
  const btns = () => p.evaluate(() => [...document.querySelectorAll('button, [role=switch], input[type=checkbox]')].map((b: any) => ((b.innerText || b.title || b.getAttribute('aria-label') || '').trim().split('\n')[0] + (b.disabled || b.getAttribute('aria-disabled') === 'true' ? '(DIS)' : ''))).filter((x) => /chain|tidy|clear|run|stop|rename|fail|duplicate|delete|new|fit|zoom|switch/i.test(x)).join(' ; '));
  console.log('toolbar:', await btns());
  console.log('hint:', (await text(p)).match(/[^\n]*(View-only|view-only)[^\n]*/g));
  await shot(p, 't9-C-board-light');
  // switcher menu
  await clickText(p, /^Chain 1/); await sleep(500); console.log('switcher:', (await p.locator('[role=menu], [role=listbox], [role=dialog]').allInnerTexts()).join('|').slice(0, 300), '| btns', await btns()); await shot(p, 't9-C-switcher-light');
  const menuBtns = await p.evaluate(() => [...document.querySelectorAll('[role=menu] button, [role=menuitem], [role=listbox] button, [role=option]')].map((b: any) => b.innerText.trim() + (b.disabled || b.getAttribute('aria-disabled') === 'true' ? '(DIS)' : '')));
  console.log('menu items', JSON.stringify(menuBtns)); await p.keyboard.press('Escape'); await sleep(300);
  const m = logMark('C'); const nc = await nodeCount(p);
  await dragNode(p, 100, 100, 400, 0); await dropRequest(p, sd.ids[2]); await p.keyboard.press('Delete'); await sleep(1500);
  console.log('nodes', nc, '->', await nodeCount(p), 'writes', JSON.stringify(logSince('C', m, /^chain:(save|create|delete)/).map((l) => l.ch)), 'hint after:', (await text(p)).match(/[^\n]*View-only workspace[^\n]*/g));
  await shot(p, 't9-C-after-blocked-light');
  // select a node -> inspector locked?
  await p.locator('.react-flow__node').first().evaluate((e: any) => e.click()); await sleep(600);
  console.log('inspector inputs', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('aside input, aside textarea, [class*=inspector] input, [class*=inspector] textarea')].map((i: any) => (i.placeholder || i.name || i.type) + (i.readOnly ? '(RO)' : '') + (i.disabled ? '(DIS)' : '')))));
  console.log('inspector btns:', await btns()); await shot(p, 't9-C-inspector-light');
  // run
  const m2 = logMark('C'); await clickText(p, /^Run chain/); await sleep(4000); console.log('run text', (await text(p)).match(/[^\n]*(200|OK|failed|passed|Last run)[^\n]*/g)?.slice(0, 4), 'writes', JSON.stringify(logSince('C', m2, /^chain:(save|create)/).map((l) => l.ch))); await shot(p, 't9-C-ran-light');
  await setTheme(p, 'dark'); await openChain(p); await sleep(500); await shot(p, 't9-C-board-dark');
  await c.browser.close(); })();
