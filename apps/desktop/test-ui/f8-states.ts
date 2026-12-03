import './f8-env';
import fs from 'node:fs';
import { asUser, shot, sleep, text, closeAll, openSettings, volt, settingsPlanText, setTheme, opens, setSub, st, OPENLOG, openTeams, sql } from './f8-lib';
const s = st();
const U = (k: string) => ({ user: s[k].id }); const O = { org: s.org };
const states: Array<[string, string, () => void]> = [
  ['IND', 'ind-pro-active', () => setSub(U('IND'), { plan: 'PRO', status: 'ACTIVE', cancelDays: null })],
  ['IND', 'ind-pro-trial', () => setSub(U('IND'), { plan: 'PRO', status: 'TRIALING', trialDays: 6 })],
  ['IND', 'ind-pro-cancelling', () => setSub(U('IND'), { plan: 'PRO', status: 'ACTIVE', cancelDays: 9 })],
  ['IND', 'ind-pro-grace', () => setSub(U('IND'), { plan: 'PRO', status: 'PAST_DUE', graceDays: 7 })],
  ['IND', 'ind-pro-restricted', () => setSub(U('IND'), { plan: 'PRO', status: 'UNPAID', graceDays: -2 })],
  ['OWN', 'own-trial', () => setSub(O, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 6, seats: 10 })],
  ['OWN', 'own-trial-last3', () => setSub(O, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 2, seats: 10 })],
  ['OWN', 'own-active', () => setSub(O, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 })],
  ['OWN', 'own-grace', () => setSub(O, { plan: 'BUSINESS', status: 'PAST_DUE', graceDays: 7, seats: 10 })],
  ['OWN', 'own-restricted', () => setSub(O, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10 })],
  ['OWN', 'own-restricted-paid', () => setSub(O, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true })],
  ['ADM', 'adm-active', () => setSub(O, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 })],
  ['ADM', 'adm-restricted', () => setSub(O, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10 })],
  ['MEM', 'mem-active', () => setSub(O, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 })],
  ['MEM', 'mem-grace', () => setSub(O, { plan: 'BUSINESS', status: 'PAST_DUE', graceDays: 7, seats: 10 })],
  ['VWR', 'vwr-active', () => setSub(O, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 })],
  ['LEG', 'leg-free', () => {}],
];
const only = process.argv[2]; const exact = process.argv[3] === 'exact';
(async () => {
  for (const [who, label, fn] of states) {
    if (only && (exact ? label !== only : !label.startsWith(only))) continue;
    fn(); fs.rmSync(OPENLOG, { force: true });
    const { page: p } = await asUser(who);
    console.log(`\n=== ${label}`); console.log((await volt(p, 'sync:status')).v?.plan?.account ? JSON.stringify((await volt(p, 'sync:status')).v.plan.account) : 'no account');
    console.log((await settingsPlanText(p)).replace(/\n+/g, ' / ')); await shot(p, `st-${label}-light`);
    // click entry button
    const btn = p.locator('[role=dialog] button:has(svg.lucide-external-link)').first();
    if (await btn.count()) { await btn.evaluate((e: HTMLElement) => e.click()); await sleep(1500); console.log('opened:', opens().join(' ; ') || '(none)'); }
    await closeAll(p); await setTheme(p, 'dark'); await openSettings(p); await shot(p, `st-${label}-dark`);
    // teams modal
    try { await openTeams(p); const t = (await text(p)); console.log('TEAMS:', t.slice(t.indexOf('Teams'), t.indexOf('Teams') + 500).replace(/\n+/g, ' / ')); await shot(p, `st-${label}-teams-dark`); } catch (e) { console.log('teams open failed'); }
    await closeAll(p); await setTheme(p, 'light'); try { await openTeams(p); await shot(p, `st-${label}-teams-light`); } catch {}
  }
  process.exit(0);
})();
