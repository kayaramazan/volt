import { connect, text, shot, sleep, st, api, deepLink } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('D');
  await page.locator('[role=dialog]').getByRole('button', { name: 'Join', exact: true }).click(); await sleep(2000);
  const t = await text(page); console.log('after join:', t.match(/Joined[^\n]*/)?.[0], '| team modal?', t.includes('YOUR TEAMS')); console.log(await shot(page, 'D-joined-light'));
  await page.keyboard.press('Escape'); await sleep(400);
  const other = (await api('POST', `/teams/${s.team.id}/invite`, s.A.token, { email: `someone-${Date.now()}@example.com`, role: 'EDITOR' })).body;
  await deepLink('D', `volt://invite/${other.code}`);
  const t2 = await text(page); console.log('MISMATCH:\n' + t2.slice(t2.search(/different|Different|Sign out/) - 200, t2.length).slice(0, 700)); await shot(page, 'D-mismatch-light');
  await browser.close(); })();
