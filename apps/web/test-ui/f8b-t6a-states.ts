import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, st, sql, setSub, type Vp } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st(); const out: Record<string, string> = {};
  const states: [string, () => void][] = [
    ['org-free', () => sql(`delete from subscriptions where organization_id='${S.org}'`)],
    ['org-trial', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 5, seats: 10 })],
    ['org-trial-expired', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: -1, seats: 10 })],
    ['org-active-monthly', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true, interval: 'MONTH' })],
    ['org-active-yearly', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true, interval: 'YEAR' })],
    ['org-cancelling', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true, interval: 'MONTH', cancelDays: 12 })],
    ['org-pastdue-grace', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 5, paid: true, interval: 'MONTH', graceDays: 6 })],
    ['org-restricted-paid', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 5, paid: true, interval: 'MONTH', graceDays: -2 })],
    ['org-restricted-neverpaid', () => setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 10, paid: false, trialDays: -9, graceDays: -2 })],
  ];
  for (const vp of ['desk', 'phone'] as Vp[]) {
    for (const who of ['owner', 'admin', 'member'] as const) {
      const { ctx, net } = await ctxFor(vp); const page = await ctx.newPage(); await cookieLogin(ctx, `${who}@f8b.test`);
      for (const [name, apply] of states) {
        if (who === 'owner' || (vp === 'desk' && who === 'admin')) apply(); else if (who === 'member' && vp === 'desk') apply();
        for (const p of ['/account/billing/', '/account/']) {
          if (who === 'member' && p !== '/account/') continue;
          if (who === 'admin' && p === '/account/' && !['org-active-monthly', 'org-pastdue-grace', 'org-restricted-paid'].includes(name)) continue;
          await page.goto(O + p, { waitUntil: 'networkidle' }); await sleep(300);
          const key = `r2-${vp}-${who}-${name}-${p === '/account/' ? 'overview' : 'billing'}`; out[key] = await bodyText(page); await shot(page, key);
        }
      }
      await ctx.close();
    }
    if (vp === 'desk') {
      // personal states
      const { ctx } = await ctxFor('desk'); const page = await ctx.newPage(); await cookieLogin(ctx, 'solo@f8b.test');
      const pst: [string, () => void][] = [
        ['user-free', () => sql(`delete from subscriptions where user_id='${S.users.solo.id}'`)],
        ['user-trial', () => setSub({ user: S.users.solo.id }, { plan: 'PRO', status: 'TRIALING', trialDays: 4 })],
        ['user-active', () => setSub({ user: S.users.solo.id }, { plan: 'PRO', status: 'ACTIVE', paid: true, interval: 'YEAR' })],
        ['user-pastdue', () => setSub({ user: S.users.solo.id }, { plan: 'PRO', status: 'PAST_DUE', paid: true, interval: 'MONTH', graceDays: 5 })],
        ['user-restricted-neverpaid', () => setSub({ user: S.users.solo.id }, { plan: 'PRO', status: 'PAST_DUE', trialDays: -9, graceDays: -2 })],
      ];
      for (const [name, apply] of pst) { apply(); for (const p of ['/account/billing/', '/account/']) { await page.goto(O + p, { waitUntil: 'networkidle' }); await sleep(300); const key = `r2-desk-solo-${name}-${p === '/account/' ? 'overview' : 'billing'}`; out[key] = await bodyText(page); await shot(page, key); } }
      await ctx.close();
    }
  }
  fs.writeFileSync(`${SCRATCH}/states-text-r2.json`, JSON.stringify(out, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
