import { connect, sleep, shot, setTheme } from './f3-lib';
import { openMocks, openSettings, dlgText } from './f3-mlib';
const ae = (p: any) => p.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e?.tagName}|${(e?.innerText ?? '').trim().slice(0, 25)}|title=${e?.title ?? ''}|aria=${e?.getAttribute('aria-label') ?? ''}|inDialog=${!!e?.closest('[role=dialog]')}`; });
(async () => { for (const who of ['A', 'C'] as const) { const a = await connect(who); const p = a.page;
  for (const th of ['light', 'dark'] as const) { await setTheme(p, th);
    await openMocks(p); console.log(who, th, 'mocks dialog autofocus:', await ae(p)); await shot(p, `m12-${who}-${th}-mocks`);
    const seen = new Set<string>(); for (let i = 0; i < 40; i++) { await p.keyboard.press('Tab'); seen.add((await ae(p)).split('|').slice(-1)[0]); } console.log('  tab x40 stays in dialog:', [...seen].join(','));
    await p.keyboard.press('Escape'); await sleep(500); console.log('  dialog closed:', !(await p.locator('[role=dialog]').count()), 'focus after Esc:', await ae(p));
    await openSettings(p); console.log(who, th, 'settings autofocus:', await ae(p)); await shot(p, `m12-${who}-${th}-settings`);
    seen.clear(); for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); seen.add((await ae(p)).split('|').slice(-1)[0]); } console.log('  tab x12 stays in dialog:', [...seen].join(','));
    await p.keyboard.press('Escape'); await sleep(500); console.log('  closed:', !(await p.locator('[role=dialog]').count()), 'focus after Esc:', await ae(p)); }
  await setTheme(p, 'light'); await a.browser.close(); } })();
