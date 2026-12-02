import { connect, sleep, shot, volt } from './f3-lib';
const ae = (p: any) => p.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e?.tagName}|${(e?.innerText ?? '').trim().slice(0, 18).replace(/\n/g, ' ')}|title=${e?.title ?? ''}|aria=${e?.getAttribute('aria-label') ?? ''}|ph=${(e as any)?.placeholder ?? ''}|inDlg=${!!e?.closest('[role=dialog],[role=alertdialog]')}`; });
const tbBtn = (p: any, sel: string) => p.evaluate((s: string) => { const b = document.querySelector(s) as HTMLElement | null; if (!b) return false; b.focus(); return document.activeElement === b; }, sel);
(async () => { const a = await connect('A'); const p = a.page; await p.keyboard.press('Escape'); await sleep(200);
  await volt(p, 'mock:stop', {});
  const cases: Array<[string, string, (() => Promise<void>)?]> = [
    ['Globals', 'button[title^="Globals"]'], ['Settings', 'button[title="Settings"]'],
    ['EnvEditor', 'button[title="Manage environments"], button[title*="nvironment"]:not([role=combobox])'],
  ];
  for (const [name, sel] of cases) { const f = await tbBtn(p, sel); if (!f) { console.log(name, 'opener not found', sel); continue; }
    const opener = await ae(p); await p.keyboard.press('Enter'); await sleep(700); const n = await p.locator('[role=dialog],[role=alertdialog]').count();
    console.log(name, 'opener', opener, '| dialogs', n, '| autofocus', await ae(p)); await shot(p, `p2a-${name}`);
    await p.keyboard.press('Escape'); await sleep(500); console.log('   after Esc: dialogs', await p.locator('[role=dialog],[role=alertdialog]').count(), 'focus', await ae(p)); }
  // Teams via Settings > Manage teams
  await tbBtn(p, 'button[title="Settings"]'); await p.keyboard.press('Enter'); await sleep(600);
  await p.getByText('Manage teams').first().evaluate((e: HTMLElement) => { e.focus?.(); e.click(); }); await sleep(800);
  console.log('Teams: dialogs', await p.locator('[role=dialog]').count(), 'autofocus', await ae(p)); await shot(p, 'p2a-Teams');
  await p.keyboard.press('Escape'); await sleep(500); console.log('   after Esc: dialogs', await p.locator('[role=dialog]').count(), 'focus', await ae(p));
  await p.keyboard.press('Escape'); await sleep(400); console.log('   2nd Esc: dialogs', await p.locator('[role=dialog]').count(), 'focus', await ae(p));
  await a.browser.close(); })();
