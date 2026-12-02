import { connect, openTeams, text, shot, sleep, api, st } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const s = st();
  const ae = () => page.evaluate(() => { const e = document.activeElement as HTMLElement; return e ? `${e.tagName} "${(e.textContent||'').slice(0,30)}" aria=${e.getAttribute('aria-label')} role=${e.getAttribute('role')}` : 'none'; });
  await page.keyboard.press('Escape'); await sleep(300);
  if (!(await text(page)).includes('MEMBERS (3)')) { await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(800); }
  console.log('state', (await text(page)).includes('MEMBERS (3)'));
  const rmb = 0;
  // role change: open select for User B
  const trig = page.locator('[role=dialog] [role=combobox]').nth(1); console.log('trigger', await trig.evaluate((e) => e.outerHTML.slice(0, 160)));
  await trig.click(); await sleep(400); await shot(page, 'A-role-select-open-dark');
  await page.getByRole('option', { name: 'Viewer' }).first().click(); await sleep(1500);
  const d = await api('GET', `/teams/${s.team.id}`, s.A.token); console.log(d.body.members.map((m: any) => m.user.name + ':' + m.role).join(','));
  await shot(page, 'A-role-changed-dark');
  await browser.close(); })();
