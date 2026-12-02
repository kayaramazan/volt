import { connect, openTeams, text, shot, sleep, api, st } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const s = st();
  await api('PATCH', `/teams/${s.team.id}/members/${s.B.id}`, s.A.token, { role: 'EDITOR' });
  const th = process.argv[2] ?? 'dark';
  if (!(await page.locator('[role=dialog]').count())) { await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(700); }
  const ae = () => page.evaluate(() => { const e = document.activeElement as HTMLElement; return `${e.tagName} "${(e.textContent||'').slice(0,30)}" aria=${e.getAttribute('aria-label')}`; });
  const dlgText = async () => (await page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop()?.textContent));
  // Transfer
  await page.getByRole('button', { name: 'Transfer ownership' }).first().click(); await sleep(500);
  console.log('TRANSFER:', await dlgText()); console.log('focus', await ae()); await shot(page, `A-transfer-${th}`);
  const confirm = page.locator('[role=dialog]').last().getByRole('button', { name: /^Transfer$/ }); console.log('confirm disabled', await confirm.isDisabled());
  await page.locator('[role=dialog]').last().locator('[role=combobox]').click(); await sleep(400); await shot(page, `A-transfer-select-${th}`);
  console.log('options', await page.getByRole('option').allTextContents());
  await page.keyboard.press('Escape'); await sleep(400);
  console.log('after esc1 dialogs', await page.locator('[role=dialog]').count(), 'select closed');
  await page.keyboard.press('Escape'); await sleep(400);
  console.log('after esc2 focus', await ae(), 'dialogs', await page.locator('[role=dialog]').count());
  if (!(await page.locator('[role=dialog]').count())) { const {openTeams}=await import('./f2-lib'); await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(700); }
  // Delete
  await page.getByRole('button', { name: 'Delete team' }).first().click(); await sleep(500);
  console.log('DELETE:', await dlgText()); await shot(page, `A-delete-${th}`);
  const del = page.locator('[role=dialog]').last().getByRole('button', { name: /^Delete team$/ }); console.log('del disabled', await del.isDisabled());
  const inp = page.locator('[role=dialog]').last().locator('input'); await inp.fill('acme team'); await inp.press('Enter'); await sleep(300);
  console.log('wrong-case enter ->dialogs', await page.locator('[role=dialog]').count(), 'disabled', await del.isDisabled());
  await inp.fill('Acme Team'); await sleep(200); console.log('match disabled', await del.isDisabled()); await shot(page, `A-delete-match-${th}`);
  await page.keyboard.press('Escape'); await sleep(300);
  await browser.close(); })();
