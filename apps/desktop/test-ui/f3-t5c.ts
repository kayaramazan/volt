import { connect, sleep, shot, text, clickText, setTheme, volt, st, nodeCount } from './f3-lib';
(async () => { const s = st(); const b = await connect('B'); const p = b.page;
  const focusInfo = () => p.evaluate(() => { const e = document.activeElement as HTMLElement; return (e?.tagName ?? '') + ' ' + ((e?.innerText ?? e?.getAttribute('title') ?? '').trim().slice(0, 30)); });
  await p.locator('button').filter({ hasText: /^Open Conflicts/ }).first().focus(); console.log('focus before:', await focusInfo());
  await clickText(p, /^Open Conflicts/); await sleep(600);
  console.log('dialog?', await p.locator('[role=dialog]').count(), (await p.locator('[role=dialog]').first().innerText()).slice(0, 300));
  await shot(p, 't5-conflicts-modal-light');
  await p.keyboard.press('Escape'); await sleep(400); console.log('after Esc dialogs', await p.locator('[role=dialog]').count(), 'focus:', await focusInfo());
  // only one strip after second Open? check strip count
  console.log('strips', await p.locator('[role=status]').count());
  // dark theme: banner + modal
  await setTheme(p, 'dark'); await shot(p, 't5-banner-dark');
  await clickText(p, /^Review/); await sleep(600); await shot(p, 't5-conflicts-modal-dark'); await p.keyboard.press('Escape'); await sleep(300);
  await setTheme(p, 'light');
  await clickText(p, /^Review/); await sleep(600);
  await clickText(p, /Restore mine/); await sleep(700);
  console.log('toast:', (await text(p)).match(/[^\n]*restored[^\n]*/g)); await shot(p, 't5-restore-toast-light');
  await sleep(1500); console.log('dialogs', await p.locator('[role=dialog]').count());
  const l = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v[0]; const g = (await volt(p, 'chain:get', { id: l.id })).v;
  console.log('B board after restore', JSON.stringify(g.board.nodes.map((n: any) => [Math.round(n.x), Math.round(n.y)])), 'banner left?', /overwritten/.test(await text(p)));
  await b.browser.close(); })();
