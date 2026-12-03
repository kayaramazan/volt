import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, dialogCheck, api, st, sql } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const S = st(); let t = '';
  let { ctx, net } = await ctxFor('desk'); let page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(400);
  await shot(page, 'teams-owner-desk'); t = await bodyText(page);
  rec('teams:list', /Backend/.test(t) && /Mobile/.test(t), '');
  rec('teams:owner-manage-buttons-no-inline-delete', (await page.getByRole('button', { name: /^Manage / }).count()) >= 2 && (await page.getByRole('button', { name: /^Delete / }).count()) === 0, '');
  await page.getByRole('button', { name: 'New team' }).click(); await sleep(300);
  rec('teams:new-team-autofocus', await page.evaluate(() => document.activeElement?.id === 'team-name'), '');
  await shot(page, 'teams-new-form-desk');
  await page.getByLabel('Team name').fill('QA'); await page.getByRole('button', { name: 'Create team' }).click(); await sleep(1000);
  t = await bodyText(page); rec('teams:create', /Team QA created/.test(t) && /QA/.test(t), '');
  await shot(page, 'teams-created-desk');
  // duplicate name
  await page.getByRole('button', { name: 'New team' }).click(); await page.getByLabel('Team name').fill('QA'); await page.getByRole('button', { name: 'Create team' }).click(); await sleep(900);
  rec('teams:create-duplicate-name', true, JSON.stringify(await page.locator('[role=alert]').allInnerTexts())); await shot(page, 'teams-create-duplicate-desk');
  rec('teams:duplicate-name-allowed', (await bodyText(page)).split('QA').length - 1 >= 2, 'two teams named QA exist (no uniqueness rule)');
  sql("delete from teams where id in (select id from teams where name='QA' limit 1)"); await page.reload({ waitUntil: 'networkidle' }); await sleep(300);
  // manage modal
  await dialogCheck(page, 'teams:manage-modal', () => page.getByRole('button', { name: 'Manage QA' }).click(), '[aria-label="Manage QA"]', 'Close');
  await page.getByRole('button', { name: 'Manage Backend' }).click(); await sleep(900);
  await shot(page, 'teams-manage-modal-desk');
  t = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? '');
  rec('teams:manage-shows-members', /Mia Member/.test(t), t.slice(0, 160));
  // add admin to Backend
  const addBtn = page.getByRole('button', { name: /Add (a )?member|Add person|Add to team/ }).first();
  console.log('modal buttons', await page.locator('dialog[open] button').allInnerTexts());
  await page.close(); page = await ctx.newPage();
  await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(300);
  await page.getByRole('button', { name: 'Manage Backend' }).click(); await sleep(800);
  const addOpen = page.locator('dialog[open] button', { hasText: /^Add/ }).first(); await addOpen.click(); await sleep(700);
  await page.getByLabel('Company member').selectOption({ label: 'Adam Admin (admin@f8b.test)' }); await page.getByLabel('Team role').selectOption('VIEWER');
  await shot(page, 'teams-add-member-desk');
  await page.getByRole('button', { name: 'Add to team' }).click(); await sleep(900);
  t = await bodyText(page); rec('teams:add-member', /Adam Admin was added to Backend/.test(t), '');
  await shot(page, 'teams-member-added-desk');
  await page.getByRole('button', { name: 'Remove Adam Admin from Backend' }).click(); await sleep(900);
  t = await bodyText(page); rec('teams:remove-member', /Adam Admin was removed from Backend/.test(t) || /removed from Backend/.test(t), t.split('\n').filter(l=>/removed/.test(l)).join('|')); await shot(page, 'teams-member-removed-desk');
  // rename
  console.log('modal text', (await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? '')).slice(0, 300));
  await page.keyboard.press('Escape'); await sleep(300);
  // delete dialog
  await page.getByRole('button', { name: 'Manage QA' }).click(); await sleep(900);
  await page.getByLabel('Team name').fill('QA renamed'); await page.getByRole('button', { name: 'Rename' }).click(); await sleep(900);
  t = await bodyText(page); rec('teams:rename', /Team renamed to QA renamed/.test(t), '');
  await shot(page, 'teams-renamed-desk');
  await page.getByRole('button', { name: 'Delete team' }).click(); await sleep(400); await shot(page, 'teams-delete-dialog-desk');
  t = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? ''); console.log('delete dialog:', t);
  await page.locator('dialog[open] button[type=submit]').click(); await sleep(1000);
  t = await bodyText(page); rec('teams:delete-ok', /Team QA renamed deleted/.test(t), '');
  await shot(page, 'teams-deleted-desk');
  await ctx.close();
  // phone
  ({ ctx, net } = await ctxFor('phone')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(400); await shot(page, 'teams-owner-phone');
  await page.getByRole('button', { name: 'Manage Backend' }).click(); await sleep(700); await shot(page, 'teams-modal-phone');
  rec('teams:phone-no-hscroll', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '');
  await ctx.close();
  // admin (not team owner) and member
  for (const who of ['admin', 'member']) {
    ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, `${who}@f8b.test`);
    await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(400); await shot(page, `teams-${who}-desk`);
    t = await bodyText(page);
    if (who === 'admin') { await page.getByRole('button', { name: 'Manage Backend' }).click(); await sleep(900); const mt = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? ''); rec('teams:admin-no-delete-team-unless-team-owner', !/Delete team/.test(mt), `modal has Delete team: ${/Delete team/.test(mt)}`); await shot(page, 'teams-admin-modal-desk'); }
    if (who === 'member') rec('teams:member-readonly', (await page.getByRole('button', { name: 'New team' }).count()) === 0 && (await page.getByRole('button', { name: /^Manage / }).count()) === 0 && (await page.getByRole('button', { name: /^Delete / }).count()) === 0, JSON.stringify((await page.locator('main button').allInnerTexts())));
    await ctx.close();
  }
  // GUEST_NOT_ALLOWED via stale list: invite+accept spare, open add form in UI, remove spare via API, then add
  const inv = await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: 'spare@f8b.test' });
  await api('POST', `/org-invites/${inv.body.code}/accept`, S.tokens.spare);
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await sleep(300);
  await page.getByRole('button', { name: 'Manage Mobile' }).click(); await sleep(700);
  await page.locator('dialog[open] button', { hasText: /^Add/ }).first().click(); await sleep(700);
  await page.getByLabel('Company member').selectOption({ label: 'Sam Spare (spare@f8b.test)' });
  const rm = await api('DELETE', `/orgs/${S.org}/members/${S.users.spare.id}`, S.tokens.owner);
  await page.getByRole('button', { name: 'Add to team' }).click(); await sleep(900);
  const dt = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? '');
  rec('teams:guest-not-allowed-copy', /can't be added as a guest/.test(dt), `remove=${rm.status} ` + dt.slice(-220));
  await shot(page, 'teams-guest-not-allowed-desk');
  console.log('roles of alerts', await page.locator('dialog[open] [role=alert]').count());
  await ctx.close();
  fs.writeFileSync(`${SCRATCH}/t5.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
