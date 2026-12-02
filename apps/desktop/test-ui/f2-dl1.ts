import { connect, text, shot, sleep, st, api, deepLink, login } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('D');
  const inv = (await api('POST', `/teams/${s.team.id}/invite`, s.A.token, { email: s.D.email, role: 'EDITOR' })).body; console.log('invite code', inv.code, inv.link);
  s.invD = inv; require('node:fs').writeFileSync(`${require('./f2-lib').SCRATCH}/state.json`, JSON.stringify(s, null, 1));
  // logged out: deep link
  await deepLink('D', `volt://invite/${inv.code}`);
  console.log('LOGGED OUT:\n' + (await text(page)).slice(0, 600)); await shot(page, 'D-invite-loggedout-light');
  await browser.close(); })();
