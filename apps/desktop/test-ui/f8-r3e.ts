import './f8-env';
import { connect, shot, sleep, text, closeAll, st, api, openTeams, setTheme, sql } from './f8-lib';
const alerts = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((e: any) => e.innerText.replace(/\n+/g, ' | ')));
(async () => { const s = st(); const { page: p } = await connect();
  sql(`insert into team_members (id, team_id, user_id, role) values (gen_random_uuid(), '${s.teamId}', '${s.LATE.id}', 'EDITOR') on conflict do nothing`);
  const tm = await api('GET', `/teams/${s.teamId}`, s.OWN.token); console.log('members guest flags', JSON.stringify((tm.body.members ?? []).map((m: any) => [m.user?.name, m.guest])));
  await p.reload(); await sleep(4000); await p.evaluate('window.__name=(f)=>f'); await openTeams(p);
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^MEMBERS \(5\)/i.test(x.innerText.trim())) as HTMLElement; b?.click(); }); await sleep(900);
  const tt = (await text(p)).replace(/\n+/g, ' / '); console.log(tt.slice(tt.indexOf('Acme CoOwner'), tt.indexOf('Acme CoOwner') + 700)); await shot(p, 'r2-guest-members-light');
  console.log('guest badge:', await p.evaluate(() => [...document.querySelectorAll('[title*="Guest"], [aria-label*="Guest"]')].map((e: any) => [e.innerText, e.title])));
  // refusal: invite LATE (in another company) by email
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^MEMBERS \(5\)/i.test(x.innerText.trim())) as HTMLElement; b?.scrollIntoView(); }); await p.locator('div:has(> div:has-text("Acme Co")) input[placeholder="Invite by email"]').last().fill(s.LATE.email); await p.keyboard.press('Enter'); await sleep(2500);
  console.log('invite alerts:', JSON.stringify(await alerts(p))); await shot(p, 'r2-guest-refusal-light');
  await closeAll(p); await setTheme(p, 'dark'); await openTeams(p); await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^MEMBERS \(5\)/i.test(x.innerText.trim())) as HTMLElement; b?.click(); }); await sleep(900); await shot(p, 'r2-guest-members-dark');
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^MEMBERS \(5\)/i.test(x.innerText.trim())) as HTMLElement; b?.scrollIntoView(); }); await p.locator('div:has(> div:has-text("Acme Co")) input[placeholder="Invite by email"]').last().fill(s.LATE.email); await p.keyboard.press('Enter'); await sleep(2500); await shot(p, 'r2-guest-refusal-dark');
  process.exit(0); })();
