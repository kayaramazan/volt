import { connect, openTeams, text, shot, sleep, setTheme } from './f2-lib';
(async () => { const { page, browser } = await connect('A');
  const st = () => page.evaluate(() => ({ pe: document.body.style.pointerEvents, dialogs: document.querySelectorAll('[role=dialog]').length, active: (document.activeElement as HTMLElement)?.getAttribute('aria-label') || document.activeElement?.textContent?.slice(0, 20) }));
  await page.keyboard.press('Escape'); await sleep(3000);
  await page.locator('button[title="New workspace"]').click(); await sleep(500);
  await page.locator('[role=dialog] [role=combobox]').click(); await sleep(300);
  await page.keyboard.press('Escape'); await sleep(600); console.log('NewWS esc1 (select open):', await st());
  await page.keyboard.press('Escape'); await sleep(600); console.log('NewWS esc2:', await st());
  await page.locator('button[title="New workspace"]').click({ timeout: 3000 }).then(() => console.log('body clickable: yes')).catch(() => console.log('body clickable: NO')); await sleep(400); await page.keyboard.press('Escape'); await sleep(400);
  // 2. Transfer dialog
  await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(700);
  const tb = page.getByRole('button', { name: 'Transfer ownership' }).first(); await tb.focus(); await tb.press('Enter'); await sleep(500);
  console.log('Transfer focus:', await st());
  await page.locator('[role=dialog]').last().locator('[role=combobox]').click(); await sleep(300);
  await page.keyboard.press('Escape'); await sleep(600); console.log('Transfer esc1 (select open):', await st());
  await page.keyboard.press('Escape'); await sleep(600); console.log('Transfer esc2 (dialog closes, focus return?):', await st());
  // 3. Remove dialog focus + return
  const rb = page.getByRole('button', { name: /Remove User C/ }); await rb.focus(); await rb.press('Enter'); await sleep(500);
  console.log('Remove dialog focus:', await st()); await shot(page, 'R2-remove-focus-light');
  await page.keyboard.press('Escape'); await sleep(600); console.log('Remove esc -> focus return:', await st());
  // leave/delete focus
  const db = page.getByRole('button', { name: 'Delete team' }).first(); await db.focus(); await db.press('Enter'); await sleep(500); console.log('Delete dialog focus:', await st());
  await page.keyboard.press('Escape'); await sleep(600); console.log('Delete esc -> focus return:', await st());
  await browser.close(); })();
