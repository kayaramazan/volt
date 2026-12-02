import { connect, openTeams, text, shot, sleep, setTheme } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const th = (process.argv[2] ?? 'light') as any;
  await setTheme(page, th); await openTeams(page);
  const inp = page.locator('[role=dialog] input[placeholder="Invite by email"]');
  await inp.fill('not-an-email'); await inp.press('Enter'); await sleep(500); console.log('invalid ->', (await text(page)).match(/Enter a valid[^\n]*/)?.[0]); await shot(page, `A-invite-invalid-${th}`);
  await inp.fill(`viewer-${Date.now()}@example.com`);
  await page.locator('[role=dialog] [role=combobox]').first().click(); await sleep(300); await page.getByRole('option', { name: 'Viewer' }).click(); await sleep(200);
  await inp.press('Enter'); await sleep(2000);
  const t = await text(page); console.log(t.slice(t.indexOf('YOUR TEAMS'), t.indexOf('YOUR TEAMS') + 900)); await shot(page, `A-invite-result-${th}`);
  await page.context().grantPermissions?.(['clipboard-read']).catch(() => {});
  const cp = page.getByRole('button', { name: /Copy invite link/ }); console.log('copy btn', await cp.count());
  if (await cp.count()) { await cp.first().click(); await sleep(500); console.log('clip:', await page.evaluate(() => navigator.clipboard.readText().catch((e) => 'ERR ' + e))); console.log('toast:', (await text(page)).match(/Invite link copied[^\n]*/)?.[0]); }
  await browser.close(); })();
