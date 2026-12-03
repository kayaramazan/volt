import './f8-env';
import { connect, shot, sleep, text, closeAll, st, api, openTeams, setTheme } from './f8-lib';
const alerts = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((e: any) => e.innerText.replace(/\n+/g, ' | ')));
(async () => { const s = st(); const { page: p } = await connect();
  let n = ((await api('GET', `/orgs/${s.org}/teams`, s.OWN.token)).body.teams as any[]).length; console.log('teams', n);
  for (let i = n; i < 10; i++) { const r = await api('POST', `/orgs/${s.org}/teams`, s.OWN.token, { name: 'T' + i }); if (r.status !== 201) { console.log('fail', r.status, JSON.stringify(r.body).slice(0, 100)); break; } }
  await p.reload(); await sleep(4000); await p.evaluate('window.__name=(f)=>f'); await openTeams(p);
  await p.locator('input[placeholder^="Team name"]').fill('Eleventh'); await p.keyboard.press('Enter'); await sleep(2500);
  console.log('alerts:', JSON.stringify(await alerts(p))); await shot(p, 'r2-teams-limit-light'); await closeAll(p); await setTheme(p, 'dark'); await openTeams(p); await p.locator('input[placeholder^="Team name"]').fill('Eleventh'); await p.keyboard.press('Enter'); await sleep(2500); await shot(p, 'r2-teams-limit-dark');
  process.exit(0); })();
