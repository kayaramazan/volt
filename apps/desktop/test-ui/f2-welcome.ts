import { connect, text, shot, sleep, deepLink, st, api, setTheme } from './f2-lib';
(async () => { const s = st(); const { page, browser } = await connect('E');
  const inv = (await api('POST', `/teams/${s.team.id}/invite`, s.A.token, { email: `w-${Date.now()}@example.com`, role: 'EDITOR' })).body;
  await deepLink('E', 'volt://invite/' + inv.code); await sleep(1000);
  let t = await text(page); console.log('WELCOME + invite link ->', t.slice(0, 220).replace(/\n/g, ' | ')); await shot(page, 'R2-welcome-invite-light');
  await page.reload(); await sleep(2500);
  await deepLink('E', 'volt://invite/short'); t = await text(page); console.log('malformed logged-out toast:', t.match(/[^\n]*isn.t valid[^\n]*/)?.[0] ?? 'NONE', '|', t.slice(0, 60).replace(/\n/g, ' | ')); await shot(page, 'R2-malformed-loggedout-light');
  await deepLink('E', 'volt://reset/' + 'B'.repeat(43)); await sleep(800); t = await text(page); console.log('WELCOME + reset link ->', t.slice(0, 200).replace(/\n/g, ' | ')); await shot(page, 'R2-welcome-reset-light');
  await browser.close(); })();
