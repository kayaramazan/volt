import { connect, sleep, shot } from './f3-lib';
const ae = (p: any) => p.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e?.tagName}|${(e?.innerText ?? '').trim().slice(0, 15)}|title=${e?.title ?? ''}|aria=${e?.getAttribute('aria-label') ?? ''}|haspopup=${e?.getAttribute('aria-haspopup')}|inDialog=${!!e?.closest('[role=dialog]')}`; });
(async () => { for (const who of ['A', 'C'] as const) { const a = await connect(who); const p = a.page;
  // settings: focus opener then Enter
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement; b.focus(); });
  await p.keyboard.press('Enter'); await sleep(600); const open = await p.locator('[role=dialog]').count();
  await p.keyboard.press('Escape'); await sleep(500); console.log(who, 'settings: opened', open, 'focus after Esc ->', await ae(p));
  // folder menu by keyboard
  await p.evaluate(() => { const bs = [...document.querySelectorAll('button[aria-haspopup="menu"]')] as HTMLElement[]; const b = bs.find((x) => x.parentElement?.innerText.trim().split('\n')[0] === 'Col')!; b.focus(); });
  console.log(who, 'trigger focused:', await ae(p));
  await p.keyboard.press('Enter'); await sleep(400);
  const items = await p.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].map((e: any) => e.innerText.trim()));
  const idx = items.indexOf('Mocks…'); for (let i = 0; i < Math.max(idx, 1) - (who === "C" ? 0 : 0); i++) await p.keyboard.press('ArrowDown'); await sleep(150);
  console.log(who, 'menu item focused', await ae(p)); await p.keyboard.press('Enter'); await sleep(700);
  console.log(who, 'mocks open', await p.locator('[role=dialog]').count(), 'title', await p.locator('[role=dialog]').first().innerText().then((t) => t.split('\n')[0]));
  await p.keyboard.press('Escape'); await sleep(500); console.log(who, 'mocks: focus after Esc ->', await ae(p));
  await a.browser.close(); } })();
