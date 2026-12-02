import { connect, sleep, shot } from './f3-lib';
import { openTeams } from './f2-lib';
const ae = (p: any) => p.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e?.tagName}|${(e?.innerText ?? '').trim().slice(0, 18).replace(/\n/g, ' ')}|aria=${e?.getAttribute('aria-label') ?? ''}|inDlg=${!!e?.closest('[role=dialog],[role=alertdialog]')}`; });
const nd = (p: any) => p.locator('[role=dialog],[role=alertdialog]').count();
(async () => { const a = await connect('B'); const p = a.page; await openTeams(p);
  for (const how of ['Escape', 'Cancel']) {
    await p.evaluate(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((x: any) => x.innerText.trim() === 'Leave team') as HTMLElement; b.focus(); }); console.log('opener', await ae(p));
    await p.keyboard.press('Enter'); await sleep(600); console.log(how, 'confirm open: dialogs', await nd(p), 'autofocus', await ae(p), '| text:', (await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop()!.innerText)).replace(/\n+/g, ' / ').slice(0, 160)); await shot(p, `p2b-confirm-${how}`);
    if (how === 'Escape') await p.keyboard.press('Escape'); else await p.evaluate(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((x: any) => x.innerText.trim() === 'Cancel') as HTMLElement; b.click(); });
    await sleep(600); console.log('  after', how, ': dialogs', await nd(p), 'focus', await ae(p)); }
  await p.keyboard.press('Escape'); await sleep(400); console.log('Teams closed, dialogs', await nd(p), 'focus', await ae(p));
  await a.browser.close(); })();
