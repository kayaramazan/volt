import './f8-env';
import { asUser, shot, sleep, text, closeAll, openTeams, st, api, setSub, setTheme, stopApp, click } from './f8-lib';
const alerts = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((e: any) => e.innerText.replace(/\n+/g, ' | ')));
(async () => { const s = st(); setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 });
  const have = ((await api('GET', '/workspaces', s.OWN.token)).body.team as any[]).length; console.log('team ws now', have);
  for (let i = have; i < 95; i++) { const r = await api('POST', '/workspaces', s.OWN.token, { name: 'bulk' + i, teamId: s.teamId }); if (r.status !== 201) { console.log('fail', i, r.status, JSON.stringify(r.body).slice(0, 120)); break; } }
  const teams = await api('GET', `/orgs/${s.org}/teams`, s.OWN.token); console.log('teams list', teams.status, JSON.stringify(teams.body).slice(0, 100));
  const { page: p } = await asUser('OWN'); await sleep(5000);
  const open = async () => { await closeAll(p); await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /new workspace/i.test(x.title || '') || /new workspace/i.test(x.getAttribute('aria-label') || '')) as HTMLElement; b?.click(); }); await sleep(900); };
  await open(); console.log('modal (95/100):', (await text(p)).replace(/\n+/g, ' / ').slice(-380)); await shot(p, 'r2-teamws-modal-95');
  const sel = p.locator('[role=dialog] select, [role=dialog] [role=combobox]'); console.log('selects', await sel.count());
  process.exit(0); })();
