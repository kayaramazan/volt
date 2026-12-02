// conflict flows: A offline edits T4 + shared global; B pushes first; A online -> overwritten
import { connect, st, sleep, shot, text, volt, openChain, dropRequest, seed, nodeCount, setOffline, topbarSync } from './f3-lib';
import { selectBoard, boardHeader } from './f3-mlib';
const sd = seed(); const WS = st().ws.id;
const ae = (p: any) => p.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e?.tagName}|${(e?.innerText ?? '').trim().slice(0, 22).replace(/\n/g, ' ')}|title=${e?.title ?? ''}|inDlg=${!!e?.closest('[role=dialog]')}`; });
const strips = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e: any) => e.innerText.trim().replace(/\n/g, ' / ')).filter((t: string) => /Updated by a teammate/.test(t)));
(async () => { const a = await connect('A'), b = await connect('B');
  await openChain(a.page); await sleep(600); await selectBoard(a.page, 'T4'); await openChain(b.page); await sleep(600); await selectBoard(b.page, 'T4');
  setOffline('A', true); await sleep(500);
  await dropRequest(a.page, sd.ids[1], -100, 100); await volt(a.page, 'globals:save', { workspaceId: WS, variables: [{ id: 'g-tok', key: 'tok', value: 'A-offline', enabled: true }] }); await sleep(2500);
  console.log('A offline: topbar', await topbarSync(a.page), '| sync', JSON.stringify((await volt(a.page, 'sync:status', {})).v).slice(0, 140));
  await dropRequest(b.page, sd.ids[2], 100, 100); await volt(b.page, 'globals:save', { workspaceId: WS, variables: [{ id: 'g-tok', key: 'tok', value: 'B-wins', enabled: true }] }); await sleep(9000);
  console.log('B pushed:', await topbarSync(b.page));
  setOffline('A', false); let seen = false; for (let i = 0; i < 20; i++) { await sleep(3000); if (/overwritten/.test(await text(a.page))) { seen = true; break; } }
  console.log('A banner seen', seen, '| strips', JSON.stringify(await strips(a.page))); await shot(a.page, 'p2e-A-banner-strip');
  const banner = (await text(a.page)).match(/[^\n]*(overwritten)[^\n]*\n[^\n]*/)?.[0]; console.log('banner:', banner);
  // Review button: focus + Enter
  await a.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => x.innerText.trim() === 'Review') as HTMLElement; b.focus(); }); console.log('review focused', await ae(a.page));
  await a.page.keyboard.press('Enter'); await sleep(800); console.log('modal rows:', (await a.page.evaluate(() => (document.querySelector('[role=dialog]') as HTMLElement).innerText)).replace(/\n+/g, ' / ')); await shot(a.page, 'p2e-A-conflicts-modal');
  await a.page.keyboard.press('Escape'); await sleep(600); console.log('after Esc from Review: dialogs', await a.page.locator('[role=dialog]').count(), 'focus', await ae(a.page));
  // Open Conflicts from the strip
  const oc = await a.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x: any) => x.innerText.trim() === 'Open Conflicts') as HTMLElement | undefined; if (!b) return false; b.focus(); return true; });
  console.log('Open Conflicts present', oc, await ae(a.page)); if (oc) { await a.page.keyboard.press('Enter'); await sleep(700); console.log(' modal open', await a.page.locator('[role=dialog]').count()); await a.page.keyboard.press('Escape'); await sleep(600); console.log(' after Esc from Open Conflicts: dialogs', await a.page.locator('[role=dialog]').count(), 'focus', await ae(a.page), '| strips', JSON.stringify(await strips(a.page))); }
  console.log('A nodes T4', await nodeCount(a.page), 'B', await nodeCount(b.page));
  await a.browser.close(); await b.browser.close(); })();
