import { connect, sleep, shot, text, click, type Who } from './f3-lib';
(async () => { const a = await connect('A'); const p = a.page; if (await p.locator('[role=dialog]').count()) await p.keyboard.press('Escape');
  console.log('hdr titles', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('header button, button[title]')].map((b: any) => b.title).filter(Boolean).slice(0, 14))));
  // real-keyboard focus return for Globals modal
  await p.locator('button[title="Globals (set by scripts)"]').focus(); await p.keyboard.press('Enter'); await sleep(600);
  console.log('dialog open', await p.locator('[role=dialog]').count()); await p.keyboard.press('Escape'); await sleep(400);
  console.log('focus after Esc (keyboard opener):', await p.evaluate(() => (document.activeElement as HTMLElement)?.title || document.activeElement?.tagName));
  // Tab order: first tab stop inside dialog
  await p.keyboard.press('Enter'); await sleep(500); await p.keyboard.press('Tab'); console.log('focus after Tab in dialog', await p.evaluate(() => { const e = document.activeElement as HTMLElement; return e?.tagName + ' ' + (e?.getAttribute('placeholder') || e?.getAttribute('aria-label') || e?.title || ''); }), 'inside dialog:', await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')));
  await p.keyboard.press('Escape'); await sleep(300);
  // Environments editor, Globals tab
  await p.locator('button[title*="nvironment" i]').first().evaluate((e: any) => e.click()).catch(() => {}); await sleep(700);
  console.log('env dialog:', (await p.locator('[role=dialog]').allInnerTexts()).join('|').replace(/\n+/g, ' ').slice(0, 300));
  await p.getByText('Globals', { exact: true }).first().evaluate((e: any) => e.click()).catch(() => {}); await sleep(600);
  console.log('globals tab:', (await p.locator('[role=dialog]').allInnerTexts()).join('|').replace(/\n+/g, ' ').slice(0, 500)); await shot(p, 'g6-A-env-globals-tab');
  await p.keyboard.press('Escape'); await a.browser.close(); })();
