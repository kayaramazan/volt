import { connect, openTeams, text, shot, sleep, api, st } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('A');
  if (!(await page.locator('[role=dialog]').count())) await openTeams(page);
  if (!(await text(page)).includes('MEMBERS (')) await sleep(0);
  const hdr = page.getByText(/Members \(\d+\)/).first(); if (!(await text(page)).match(/MEMBERS \(\d+\)\nUser/)) { await hdr.click(); await sleep(800); }
  // remove C
  await page.getByRole('button', { name: /Remove User C/ }).click(); await sleep(400);
  await page.locator('[role=dialog]').last().getByRole('button', { name: /^Remove$/ }).click(); await sleep(1500);
  let t = await text(page); console.log('remove toast:', t.match(/Removed [^\n]*/)?.[0], '| C still listed:', t.includes('User C')); await shot(page, 'A-removed-light');
  // transfer to D
  await page.getByRole('button', { name: 'Transfer ownership' }).first().click(); await sleep(400);
  const d = page.locator('[role=dialog]').last(); await d.locator('[role=combobox]').click(); await sleep(300);
  await page.getByRole('option', { name: /User D/ }).click(); await sleep(200); await shot(page, 'A-transfer-picked-light');
  await d.getByRole('button', { name: /^Transfer$/ }).click(); await sleep(300); await shot(page, 'A-transfer-pending-light'); await sleep(1500);
  t = await text(page); console.log('transfer toast:', t.match(/[^\n]* is now the owner[^\n]*/)?.[0]); await shot(page, 'A-transferred-light');
  console.log(t.slice(t.indexOf('YOUR TEAMS'), t.indexOf('YOUR TEAMS') + 500));
  await browser.close(); })();
