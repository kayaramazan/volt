import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, st, setSub, sql } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st();
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 10, paid: false, trialDays: -9, graceDays: -2 });
  for (const who of ['owner', 'admin', 'member']) for (const p of ['/account/', '/account/billing/', '/account/teams/', '/account/members/', '/account/settings/']) {
    const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, `${who}@f8b.test`); const page = await ctx.newPage();
    await page.goto(O + p, { waitUntil: 'networkidle' }); await sleep(500); const t = await bodyText(page);
    if (/access to this page/.test(t)) { await ctx.close(); continue; }
    const hits = t.split('\n').filter((l) => /read-only|read only|Renew/i.test(l));
    rec(`m1:neverpaid:${who}:${p}:no-read-only-wording`, hits.length === 0, hits.join(' | '));
    if (p === '/account/') await shot(page, `r2-m1-${who}-overview`);
    await ctx.close();
  }
  // paid lapsed still read-only
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 5, paid: true, interval: 'MONTH', graceDays: -2 });
  for (const who of ['owner', 'admin', 'member']) { const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, `${who}@f8b.test`); const page = await ctx.newPage(); await page.goto(O + '/account/', { waitUntil: 'networkidle' }); await sleep(500); const t = await bodyText(page); rec(`m1:paid-lapsed:${who}:still-read-only`, /read-only/i.test(t), ''); await ctx.close(); }
  // L9 placeholder, L3 cancel copy
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 8, paid: true, interval: 'MONTH' });
  let { ctx } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test'); let page = await ctx.newPage();
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400);
  const ph = await page.getByLabel('Invite by email').getAttribute('placeholder'); rec('l9:invite-placeholder', !!ph, String(ph));
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(400);
  const section = (await bodyText(page)).split('\n').filter((l) => /read-only/.test(l)).join(' | ');
  await page.getByRole('button', { name: 'Cancel subscription' }).click(); await sleep(300);
  const dlg = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? '');
  rec('l3:cancel-copy-consistent', /over the Free limits/.test(dlg) === /over the Free limits/.test(section), `dialog=${dlg.slice(0, 200)} | section=${section}`);
  await ctx.close();
  // L5 nav at 390 and 320
  for (const w of [390, 320]) { ({ ctx } = await ctxFor('phone')); page = await ctx.newPage(); await page.setViewportSize({ width: w, height: 844 }); await cookieLogin(ctx, 'owner@f8b.test'); await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500);
    const info = await page.evaluate(() => { const n = document.querySelector('nav'); const links = Array.from(n!.querySelectorAll('a')).map((a) => { const r = a.getBoundingClientRect(); return { t: a.textContent, l: Math.round(r.left), r: Math.round(r.right), h: Math.round(r.height) }; }); return { links, hs: document.documentElement.scrollWidth > innerWidth + 1, nav: n!.scrollWidth > n!.clientWidth + 1 }; });
    rec(`l5:nav-${w}:all-links-visible`, info.links.every((l) => l.r <= w && l.l >= 0) && !info.hs && !info.nav, JSON.stringify(info)); await shot(page, `r2-l5-nav-${w}`); await ctx.close(); }
  // seats card used > cap warning (owner, trial-ended grace + restricted)
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'PAST_DUE', seats: 10, paid: false, trialDays: -9, graceDays: 5 });
  ({ ctx } = await ctxFor('desk')); await cookieLogin(ctx, 'owner@f8b.test'); page = await ctx.newPage(); await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500);
  const tt = await bodyText(page); rec('seats:over-cap-copy-in-grace', /your plan includes/.test(tt) || !/of 1 in use/.test(tt), tt.split('\n').filter((l) => /in use|plan includes/.test(l)).join(' | ')); await shot(page, 'r2-seats-grace-desk'); await ctx.close();
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 5, seats: 10 });
  fs.writeFileSync(`${SCRATCH}/t12.json`, JSON.stringify(results, null, 1)); await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
