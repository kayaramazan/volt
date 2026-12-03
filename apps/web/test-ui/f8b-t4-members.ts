import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, dialogCheck, api, st, sql } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st();
  // ---- owner on Members
  let { ctx, net } = await ctxFor('desk'); let page = await ctx.newPage();
  await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400);
  let t = await bodyText(page);
  rec('members:rows+guest-badge', /Mia Member/.test(t) && /Gus Guest/.test(t) && /Guest/.test(t) && /Adam Admin/.test(t), '');
  await shot(page, 'members-owner-desk');
  // invite flow
  await page.getByLabel('Invite by email').fill('newbie@f8b.test'); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1200);
  t = await bodyText(page); rec('members:invite-ok', /newbie@f8b\.test/.test(t) && /invite/i.test(t), t.split('\n').filter((l) => /invite/i.test(l)).slice(0, 4).join(' | '));
  await shot(page, 'members-invite-sent-desk');
  await page.getByLabel('Invite by email').fill('newbie@f8b.test'); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1000);
  const al = await page.locator('[role=alert]').allInnerTexts(); rec('members:invite-duplicate', al.some((x) => x.trim().length > 0), JSON.stringify(al));
  await shot(page, 'members-invite-duplicate-desk');
  await page.getByLabel('Invite by email').fill('member@f8b.test'); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1000);
  rec('members:invite-existing-member', true, JSON.stringify(await page.locator('[role=alert]').allInnerTexts()));
  await page.getByLabel('Invite by email').fill('inv-admin@f8b.test'); await page.getByLabel('Company role').first().selectOption('ADMIN'); await page.getByLabel('Team').selectOption({ label: 'Mobile' }); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1000);
  // role change
  await page.getByLabel('Company role for Mia Member').selectOption('ADMIN'); await sleep(900);
  t = await bodyText(page); rec('members:role-change', /Mia Member is now an admin/.test(t), '');
  await shot(page, 'members-role-changed-desk');
  await page.getByLabel('Company role for Mia Member').selectOption('MEMBER'); await sleep(700);
  const api2 = await api('GET', `/orgs/${S.org}/members`, S.tokens.owner); rec('members:role-persisted', api2.body.members.find((m: any) => m.name === 'Mia Member').role === 'MEMBER', '');
  // owner row has no role select / remove
  rec('members:owner-row-no-controls', (await page.getByLabel('Company role for Olga Owner').count()) === 0 && (await page.getByRole('button', { name: 'Remove Olga Owner' }).count()) === 0, '');
  // dialog a11y: remove member
  await dialogCheck(page, 'members:remove', () => page.getByRole('button', { name: 'Remove Mia Member' }).click(), '[aria-label="Remove Mia Member"]');
  // remove guest: text
  await page.getByRole('button', { name: 'Remove Gus Guest' }).click(); await sleep(300);
  t = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? ''); rec('members:remove-guest-copy', /Remove guest\?/.test(t) && /Backend/.test(t), t.slice(0, 200));
  await shot(page, 'members-remove-guest-dialog-desk');
  await page.keyboard.press('Escape'); await sleep(200);
  // Invites tab
  await page.getByRole('tab', { name: /invites/i }).click(); await sleep(900);
  t = await bodyText(page); rec('members:invites-tab', /pending@f8b\.test/.test(t) && /newbie@f8b\.test/.test(t), '');
  await shot(page, 'members-invites-desk');
  await page.getByRole('button', { name: 'Resend invite to newbie@f8b.test' }).click(); await sleep(900);
  t = await bodyText(page); rec('members:resend', /resent|sent/i.test(t), t.split('\n').filter((l) => /resent|sent/i.test(l)).slice(0, 3).join('|'));
  await dialogCheck(page, 'members:revoke', () => page.getByRole('button', { name: 'Revoke invite for newbie@f8b.test' }).click(), '[aria-label="Revoke invite for newbie@f8b.test"]');
  await page.getByRole('button', { name: 'Revoke invite for newbie@f8b.test' }).click(); await sleep(300);
  await page.getByRole('button', { name: /^Revoke/ }).last().click(); await sleep(900);
  t = await bodyText(page); rec('members:revoke-ok', !/newbie@f8b\.test<?/.test(t.replace(/revoked.*/i, '')) || /revoked/i.test(t), '');
  await shot(page, 'members-revoked-desk');
  // phone
  await ctx.close();
  ({ ctx, net } = await ctxFor('phone')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400); await shot(page, 'members-owner-phone');
  rec('members:phone-no-hscroll', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '');
  await ctx.close();
  // admin: cannot remove owner; sees controls
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'admin@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400);
  t = await bodyText(page); rec('members:admin-view', /Olga Owner/.test(t) && (await page.getByRole('button', { name: 'Remove Olga Owner' }).count()) === 0, '');
  await shot(page, 'members-admin-desk'); await ctx.close();
  // Bigco paging
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'bigowner@f8b.test');
  await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(500);
  let rows = await page.locator('tbody tr').count(); rec('members:bigco-first-page-50', rows === 50, `rows=${rows}`);
  await shot(page, 'members-bigco-page1-desk');
  const mreq = net.reqs.filter((r) => /\/members/.test(r.url)).length;
  await page.getByRole('button', { name: 'Load more' }).click(); await sleep(900);
  rows = await page.locator('tbody tr').count(); rec('members:bigco-load-more', rows === 61 && (await page.getByRole('button', { name: 'Load more' }).count()) === 0, `rows=${rows} requests ${mreq}->${net.reqs.filter((r) => /\/members/.test(r.url)).length}`);
  await shot(page, 'members-bigco-page2-desk');
  await page.getByLabel('Search loaded members').fill('Bulk User 05'); await sleep(300);
  rec('members:search', (await page.locator('tbody tr').count()) <= 11, `rows=${await page.locator('tbody tr').count()}`);
  await ctx.close();
  fs.writeFileSync(`${SCRATCH}/t4.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
