import { connect, openTeams, sleep, shot } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); await page.reload(); await sleep(3500);
  const st = () => page.evaluate(() => ({ pe: document.body.style.pointerEvents, dialogs: document.querySelectorAll('[role=dialog]').length, active: (document.activeElement as HTMLElement)?.getAttribute('aria-label') || document.activeElement?.textContent?.trim().slice(0, 20) }));
  await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(700);
  for (const [name, label, closeBtn] of [['Remove', /Remove User B/, null], ['Transfer', /Transfer ownership/, null], ['Delete', /Delete team/, null]] as const) {
    const b = page.getByRole('button', { name: label }).first(); await b.focus(); await b.press('Enter'); await sleep(500);
    console.log(name, 'open', JSON.stringify(await st()));
    await page.keyboard.press('Escape'); await sleep(700); console.log(name, 'esc ->', JSON.stringify(await st()), '(expect opener:', label, ')');
  }
  await shot(page, 'R2-focus-after-esc-light');
  await browser.close(); })();
