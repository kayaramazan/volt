import { connect, sleep } from './f3-lib';
(async () => { const a = await connect('A'); const p = a.page; if (await p.locator('[role=dialog]').count()) await p.keyboard.press('Escape');
  await p.locator('button[title="Globals (set by scripts)"]').focus(); await p.keyboard.press('Enter'); await sleep(600);
  const seen: string[] = []; let out = false; for (let i = 0; i < 25; i++) { await p.keyboard.press('Tab'); const r = await p.evaluate(() => ({ inside: !!document.activeElement?.closest('[role=dialog]'), d: ((document.activeElement as HTMLElement)?.getAttribute('placeholder') || (document.activeElement as HTMLElement)?.getAttribute('aria-label') || (document.activeElement as HTMLElement)?.innerText || document.activeElement?.tagName || '').slice(0, 14) })); if (!r.inside) out = true; seen.push(r.d); }
  console.log('escaped dialog?', out, seen.join(' > ')); await p.keyboard.press('Escape'); await a.browser.close(); })();
