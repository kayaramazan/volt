import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, api, st, sql, setSub, loginTok } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st(); for (const k of ['owner', 'admin']) S.tokens[k] = await loginTok(S.users[k].email);
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 5, seats: 10 });
  sql(`delete from team_invites where email like 'fill%'`);
  let { ctx } = await ctxFor('desk'); let page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400);
  const used0 = (await bodyText(page)).match(/(\d+) of (\d+) seats used/)?.slice(1).join('/');
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) { const r = await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: `fill${i}@f8b.test` }); if (r.status >= 300) { console.log('api stop at', i, r.status, JSON.stringify(r.body).slice(0, 200)); break; } ids.push(r.body.id); }
  await page.getByLabel('Invite by email').fill('toomany@f8b.test'); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1200);
  const box = await page.locator('[role=alert]').allInnerTexts(); rec('limits:invite-402-box-owner', box.some((x) => /seat/i.test(x)), `used0=${used0} box=${JSON.stringify(box)}`); await shot(page, 'limits-402-owner-desk');
  await page.reload({ waitUntil: 'networkidle' }); await sleep(600); const t = await bodyText(page);
  rec('limits:full-form-disabled', /No free seats/.test(t) && await page.getByRole('button', { name: 'Send invite' }).isDisabled(), t.split('\n').filter((l) => /free seats|Add seats/.test(l)).join('|')); await shot(page, 'limits-full-owner-desk');
  await ctx.close();
  ({ ctx } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'admin@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(600);
  const ta = await bodyText(page); rec('limits:full-admin-copy', /No free seats/.test(ta), ta.split('\n').filter((l) => /free seats|owner|Add seats/i.test(l)).join('|')); await shot(page, 'limits-full-admin-desk');
  await ctx.close();
  // teams cap (Business 10): create 8 more teams via API then UI at cap
  ({ ctx } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  for (let i = 0; i < 12; i++) { const r = await api('POST', `/orgs/${S.org}/teams`, S.tokens.owner, { name: `Cap${i}` }); if (r.status >= 300) { console.log('team api stop', i, r.status); break; } }
  await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(500); const tt = await bodyText(page);
  rec('limits:teams-cap', /Your plan allows 10 teams/.test(tt) && await page.getByRole('button', { name: 'New team' }).isDisabled(), tt.split('\n').filter((l) => /teams/.test(l)).slice(0, 3).join('|')); await shot(page, 'limits-teams-cap-desk');
  await ctx.close();
  sql(`delete from teams where name like 'Cap%'`); sql(`delete from team_invites where email like 'fill%' or email like 'toomany%'`);
  fs.writeFileSync(`${SCRATCH}/t6c.json`, JSON.stringify(results, null, 1)); await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
