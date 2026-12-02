import { connect, sleep, shot, text, click, setTheme, type Who } from './f3-lib';
(async () => { const who = (process.argv[2] ?? 'A') as Who; const a = await connect(who); const p = a.page;
  for (const th of ['light', 'dark'] as const) { await setTheme(p, th);
    if (await p.locator('.react-flow__pane').count()) await click(p, 'button[title="Request chain board"]');
    await click(p, 'button[title="Globals (set by scripts)"]'); await sleep(900);
    const d = p.locator('[role=dialog]').first(); console.log(who, th, 'dialog text:', JSON.stringify((await d.innerText()).replace(/\n+/g, ' | ').slice(0, 420)));
    console.log(' inputs', JSON.stringify(await d.locator('input').evaluateAll((is: any[]) => is.map((i) => `${i.placeholder}|${i.type}|${i.readOnly ? 'RO' : ''}${i.disabled ? 'DIS' : ''}`))));
    await shot(p, `g5-${who}-globals-${th}`);
    if (th === 'light') { await p.keyboard.press('Escape'); await sleep(300); console.log(' focus after Esc:', await p.evaluate(() => (document.activeElement as HTMLElement)?.title || document.activeElement?.tagName)); await click(p, 'button[title="Globals (set by scripts)"]'); await sleep(300); }
    await p.keyboard.press('Escape'); await sleep(300); }
  await a.browser.close(); })();
