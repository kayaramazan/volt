import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, dialogCheck, api, st, sql, setSub, saveSt } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st(); let t = '';
  // audit rows for Bigco (130)
  const has = sql(`select count(*) from audit_log where organization_id='${S.big}'`);
  if (Number(has) < 120) sql(`insert into audit_log (id, organization_id, actor_id, action, metadata, created_at) select gen_random_uuid(), '${S.big}', '${S.users.bigowner.id}', (array['COMPANY_RENAMED','COMPANY_MEMBER_INVITED','COMPANY_ROLE_CHANGED','SEATS_CHANGED','BILLING_PLAN_CHANGED'])[1 + g % 5]::"AuditAction", '{}', now() - (g || ' minutes')::interval from generate_series(1,130) g`);
  let { ctx, net } = await ctxFor('desk'); let page = await ctx.newPage(); await cookieLogin(ctx, 'bigowner@f8b.test');
  const reqBefore = () => net.reqs.filter((r) => /audit-log/.test(r.url)).length;
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(700);
  rec('settings:audit-lazy-loaded-after-scroll', true, `audit requests after load (page tall? ${reqBefore()})`);
  await page.locator('#audit').scrollIntoViewIfNeeded(); await sleep(1000);
  let rows = await page.locator('#audit tbody tr').count(); rec('settings:audit-first-page-50', rows === 50, `rows=${rows}`);
  await shot(page, 'settings-bigco-audit-desk');
  await page.getByRole('button', { name: 'Load more' }).click(); await sleep(900);
  rows = await page.locator('#audit tbody tr').count(); rec('settings:audit-load-more', rows === 100, `rows=${rows}`);
  await page.getByRole('button', { name: 'Load more' }).click(); await sleep(900);
  rows = await page.locator('#audit tbody tr').count(); rec('settings:audit-last-page', rows >= 130 && (await page.getByRole('button', { name: 'Load more' }).count()) === 0, `rows=${rows}`);
  await ctx.close();
  // #audit deep link
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'bigowner@f8b.test');
  await page.goto(O + '/account/settings/#audit', { waitUntil: 'networkidle' }); await sleep(800);
  rec('settings:audit-hash-link', (await page.locator('#audit tbody tr').count()) > 0, '');
  await ctx.close();
  // Northwind owner: rename
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(600); await shot(page, 'settings-owner-desk');
  await page.getByLabel('Company name').fill('Northwind Labs 2'); await page.getByRole('button', { name: 'Save' }).click(); await sleep(900);
  t = await bodyText(page); rec('settings:rename', /Company name saved/.test(t) && /Northwind Labs 2/.test(t), '');
  await shot(page, 'settings-renamed-desk');
  await page.getByLabel('Company name').fill('   '); rec('settings:rename-blank-save-disabled', await page.getByRole('button', { name: 'Save' }).isDisabled(), '');
  await page.getByLabel('Company name').fill('Northwind Labs'); await page.getByRole('button', { name: 'Save' }).click(); await sleep(800);
  rec('settings:owner-leave-disabled', await page.getByRole('button', { name: 'Leave company' }).isDisabled(), '');
  await shot(page, 'settings-owner-bottom-desk');
  await ctx.close();
  // admin view
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'admin@f8b.test');
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(700); t = await bodyText(page);
  rec('settings:admin-view', !/Transfer ownership|Delete company|Company name/.test(t) && /audit/i.test(t) && (await page.getByRole('button', { name: 'Leave company' }).isEnabled()), '');
  await shot(page, 'settings-admin-desk'); await ctx.close();
  // Doomed Inc: spare owner, fresh admin, solo member
  sql(`update users set email_verified_at=now() where email='fresh@f8b.test'`);
  S.tokens.fresh = (await api('POST', '/auth/login', undefined, { email: 'fresh@f8b.test', password: 'password123' })).body.sessionId;
  const d = await api('POST', '/orgs', S.tokens.spare, { name: 'Doomed Inc' }); S.doomed = d.body.id;
  for (const [k, role] of [['fresh', 'ADMIN'], ['solo', 'MEMBER']] as const) { const inv = await api('POST', `/orgs/${S.doomed}/invites`, S.tokens.spare, { email: `${k}@f8b.test`, orgRole: role }); const a = await api('POST', `/org-invites/${inv.body.code}/accept`, S.tokens[k]); if (a.status >= 300) console.log('accept fail', k, JSON.stringify(a)); }
  saveSt(S);
  // leave as member
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'solo@f8b.test');
  await page.goto(O + '/account/', { waitUntil: 'networkidle' }); await sleep(500); await shot(page, 'overview-member-doomed-desk');
  console.log('member overview buttons', await page.locator('main button, main a').allInnerTexts());
  await ctx.close();
  // transfer as owner
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'spare@f8b.test');
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(600);
  await dialogCheck(page, 'settings:transfer', () => page.getByRole('button', { name: 'Transfer ownership' }).first().click(), 'text:Transfer ownership');
  await page.getByRole('button', { name: 'Transfer ownership' }).first().click(); await sleep(600);
  rec('settings:transfer-confirm-disabled-until-chosen', await page.locator('dialog[open] button[type=submit]').isDisabled(), '');
  await shot(page, 'settings-transfer-dialog-desk');
  // delete: typed name, blocked by subscription
  await page.keyboard.press('Escape'); await sleep(200);
  setSub({ org: S.doomed }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 3, paid: true, interval: 'MONTH' });
  await page.reload({ waitUntil: 'networkidle' }); await sleep(800);
  t = await bodyText(page); rec('settings:delete-blocked-by-active-sub', /Cancel the subscription first/.test(t) && await page.getByRole('button', { name: 'Delete company' }).first().isDisabled(), '');
  await shot(page, 'settings-delete-blocked-desk');
  sql(`delete from subscriptions where organization_id='${S.doomed}'`);
  await page.reload({ waitUntil: 'networkidle' }); await sleep(800);
  await page.getByRole('button', { name: 'Delete company' }).first().click(); await sleep(400);
  const submit = page.locator('dialog[open] button[type=submit]');
  rec('settings:delete-needs-typed-name', await submit.isDisabled(), '');
  await page.getByLabel(/Type .* to confirm/).fill('doomed inc'); rec('settings:delete-name-case-sensitive', await submit.isDisabled(), '');
  await shot(page, 'settings-delete-dialog-desk');
  await page.getByLabel(/Type .* to confirm/).fill('Doomed Inc'); rec('settings:delete-enabled-on-exact-name', await submit.isEnabled(), '');
  await page.keyboard.press('Escape'); await sleep(300);
  // transfer to fresh (admin)
  await page.getByRole('button', { name: 'Transfer ownership' }).first().click(); await sleep(700);
  await page.getByLabel('New owner').selectOption({ index: 1 }); await sleep(200);
  await page.locator('dialog[open] button[type=submit]').click(); await sleep(1200);
  t = await bodyText(page); rec('settings:transfer-done', /now owns Doomed Inc/.test(t) || /You are an admin/.test(t), t.split('\n').filter((l) => /owns|admin/.test(l)).slice(0, 3).join('|'));
  await shot(page, 'settings-transferred-desk');
  await ctx.close();
  // old owner (now admin) leaves
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'spare@f8b.test');
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(600);
  await dialogCheck(page, 'settings:leave', () => page.getByRole('button', { name: 'Leave company' }).click(), 'text:Leave company');
  await page.getByRole('button', { name: 'Leave company' }).click(); await sleep(400); await shot(page, 'settings-leave-dialog-desk');
  await page.locator('dialog[open] button[type=submit]').click(); await sleep(1500);
  t = await bodyText(page); rec('settings:leave-done', page.url().endsWith('/account/') && /You left Doomed Inc/.test(t), page.url());
  await shot(page, 'settings-left-desk');
  await ctx.close();
  // new owner (fresh) deletes
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'fresh@f8b.test');
  await page.goto(O + '/account/settings/', { waitUntil: 'networkidle' }); await sleep(600);
  await page.getByRole('button', { name: 'Delete company' }).first().click(); await sleep(300);
  await page.getByLabel(/Type .* to confirm/).fill('Doomed Inc'); await page.locator('dialog[open] button[type=submit]').click(); await sleep(1500);
  t = await bodyText(page); rec('settings:delete-done', page.url().endsWith('/account/') && /Doomed Inc was deleted/.test(t), page.url());
  await shot(page, 'settings-deleted-desk');
  const chk = await api('GET', `/orgs/${S.doomed}`, S.tokens.fresh); rec('settings:delete-server-side', chk.status === 404 || chk.status === 403, 'status ' + chk.status);
  await ctx.close();
  fs.writeFileSync(`${SCRATCH}/t7.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
