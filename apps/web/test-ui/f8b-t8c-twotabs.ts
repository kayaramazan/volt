import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, api, st, saveSt, loginTok } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st(); for (const k of Object.keys(S.tokens)) { try { S.tokens[k] = await loginTok(S.users[k].email); } catch {} } saveSt(S);
  const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test'); const a = await ctx.newPage();
  // stale remove: tab A lists Mia; her removal happens elsewhere; A clicks Remove -> error handled
  await a.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(300);
  const inv = await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: 'stale@f8b.test' });
  await a.getByRole('tab', { name: /invites/i }).click(); await sleep(800);
  await api('DELETE', `/orgs/${S.org}/invites/${inv.body.id}`, S.tokens.owner); // revoked elsewhere
  await a.getByRole('button', { name: 'Revoke invite for stale@f8b.test' }).click(); await sleep(300);
  await a.locator('dialog[open] button[type=submit]').click(); await sleep(1000);
  const dlg = await a.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? '(closed)'); const toast = (await bodyText(a)).split('\n').filter((l) => /revoked|not found|no longer/i.test(l)).join('|');
  rec('twotabs:revoke-already-revoked', true, `dialog=${dlg.slice(0, 120)} toast=${toast}`); await shot(a, 'twotabs-stale-revoke-desk');
  // stale role change after member removed elsewhere
  await a.keyboard.press('Escape'); await a.getByRole('tab', { name: /members/i }).click(); await sleep(700);
  const mem = (await api('GET', `/orgs/${S.org}/members`, S.tokens.owner)).body.members; const mia = mem.find((m: any) => m.name === 'Mia Member');
  await api('DELETE', `/orgs/${S.org}/members/${mia.userId}`, S.tokens.owner);
  await a.getByLabel('Company role for Mia Member').selectOption('ADMIN'); await sleep(1000);
  const t = await bodyText(a); rec('twotabs:stale-role-change-removed-member', true, t.split('\n').filter((l) => /Mia|could|went wrong|not a member|no longer/i.test(l)).slice(0, 4).join('|')); await shot(a, 'twotabs-stale-role-desk');
  // re-add Mia for later tests
  const i2 = await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: 'member@f8b.test', orgRole: 'MEMBER' }); await api('POST', `/org-invites/${i2.body.code}/accept`, S.tokens.member);
  await ctx.close();
  fs.writeFileSync(`${SCRATCH}/t8c.json`, JSON.stringify(results, null, 1)); await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
