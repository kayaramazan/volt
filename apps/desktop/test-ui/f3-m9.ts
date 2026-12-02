import { connect, st, sleep, shot, volt, clickText } from './f3-lib';
import { openFolderMenu, menuItems, dlgText, get } from './f3-mlib';
(async () => { const c = await connect('C'); const p = c.page; await p.evaluate(() => { window.confirm = () => true; });
  await sleep(500); console.log('C menu ok', await openFolderMenu(p)); console.log('C menu items', await menuItems(p)); await shot(p, 'm9-C-menu');
  await clickText(p, /^Mocks…/, '[role=menuitem]'); await sleep(700); await shot(p, 'm9-C-mocks-readonly');
  console.log('C dlg', (await dlgText(p)).replace(/\n+/g, ' / ').slice(0, 300));
  console.log(await p.evaluate(() => [...document.querySelectorAll('[role=dialog] input,[role=dialog] button,[role=dialog] textarea,.cm-content')].map((e: any) => `${e.tagName}|${(e.innerText ?? '').trim().slice(0, 15)}|${e.type ?? ''}|dis=${e.disabled}|ro=${e.readOnly}|ce=${e.getAttribute?.('contenteditable')}`)));
  // try toggling a route enable
  const before = (await volt(p, 'collection:list', { workspaceId: st().ws.id })).v.find((x: any) => x.name === 'Col').mocks.map((m: any) => m.enabled);
  await p.locator('[role=dialog] input[type=checkbox]').first().evaluate((e: HTMLElement) => e.click()); await sleep(900);
  const after = (await volt(p, 'collection:list', { workspaceId: st().ws.id })).v.find((x: any) => x.name === 'Col').mocks.map((m: any) => m.enabled); console.log('enabled before/after click', before, after);
  console.log('hint text?', (await p.evaluate(() => document.body.innerText)).includes('View-only')); await shot(p, 'm9-C-after-toggle-attempt');
  await p.keyboard.press('Escape'); await sleep(300);
  // C starts/stops server
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement; b.click(); }); await sleep(600);
  await p.locator('[role=dialog] input').first().fill('3778'); await clickText(p, /^\s*Start\s*$/, '[role=dialog] button'); await sleep(1200);
  console.log('C status', JSON.stringify((await volt(p, 'mock:status', {})).v), JSON.stringify(await get(3778, '/hello'))); await shot(p, 'm9-C-server-running');
  await clickText(p, /^\s*Stop\s*$/, '[role=dialog] button'); await sleep(900);
  console.log('C stopped', JSON.stringify((await volt(p, 'mock:status', {})).v)); await p.keyboard.press('Escape');
  await c.browser.close(); })();
