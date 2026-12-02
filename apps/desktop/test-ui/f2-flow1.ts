import { connect, openTeams, text, shot, sleep, setTheme, api, st, type Who } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const s = st();
  const log = async (l: string) => console.log(`--${l}--\n` + (await text(page)).split('Teams\nCREATE')[1]?.slice(0, 700));
  // dark member panel
  await setTheme(page, 'dark'); await openTeams(page); await page.getByText(/Members \(\d+\)/).first().click(); await sleep(1000);
  await shot(page, 'A-members-expanded-dark');
  // role change B -> Viewer
  const sel = page.locator('select, [role=combobox]');
  console.log('select count', await sel.count(), await page.evaluate(() => document.querySelector('select') ? 'native' : 'custom'));
  await sel.first().selectOption?.('VIEWER').catch((e: any) => console.log('selectOption err', String(e).slice(0, 80)));
  await sleep(1200); await log('after role change'); await shot(page, 'A-role-change-dark');
  const d = await api('GET', `/teams/${s.team.id}`, s.A.token); console.log(d.body.members.map((m: any) => m.user.name + ':' + m.role).join(','));
  // remove dialog
  await page.getByRole('button', { name: /Remove User/ }).first().click(); await sleep(500);
  console.log('dlg:', (await text(page)).split('Remove User')[1]?.slice(0, 300)); await shot(page, 'A-remove-dialog-dark');
  console.log('focused:', await page.evaluate(() => document.activeElement?.textContent));
  await page.keyboard.press('Escape'); await sleep(300);
  console.log('focus back:', await page.evaluate(() => (document.activeElement as any)?.getAttribute('aria-label')));
  await browser.close(); })();
