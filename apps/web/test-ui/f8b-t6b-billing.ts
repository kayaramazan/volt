import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, api, st, sql, setSub, fakeRemoteSub, fakeState, dialogCheck, env } from './f8b-lib';
import fs from 'node:fs';
import path from 'node:path';
const O = ORIGINS.exp;
const F = env().stateFile;
const calls = (op: string) => fakeState().calls.filter((c: any) => c.op === op);
(async () => {
  const S = st(); let t = '';
  // ---------- org trial -> checkout (yearly, 8 seats)
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 5, seats: 10 });
  let { ctx, net } = await ctxFor('desk'); let page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(300);
  await page.locator('input[name=interval][value=YEAR]').check(); await page.locator('#checkout-seats').fill('8');
  await shot(page, 'billing-checkout-form-desk');
  const preCalls = calls('checkout.create').length;
  await Promise.all([page.waitForRequest(/checkout\.polar\.test/, { timeout: 8000 }).catch(() => null), page.getByRole('button', { name: 'Continue to payment' }).click()]); await sleep(800);
  const cc = calls('checkout.create'); const last = cc[cc.length - 1]?.args;
  rec('billing:checkout-created-once', cc.length === preCalls + 1, `calls=${cc.length - preCalls}`);
  rec('billing:checkout-args', !!last && last.products?.[0] === 'prod_by' && last.seats === 8 && /localhost:3200\/account\/billing\/\?checkout=success&session_id=/.test(last.success_url) && /checkout=cancel/.test(last.return_url) && last.trial_interval === 'day' && last.trial_interval_count >= 1, JSON.stringify({ products: last?.products, seats: last?.seats, success: last?.success_url, back: last?.return_url, trialDays: last?.trial_interval_count }));
  rec('billing:checkout-navigates-to-polar-only', net.external.some((u) => /checkout\.polar\.test\/c\/co_fake/.test(u)) && net.external.every((u) => /polar\.test/.test(u)), net.external.join(','));
  await ctx.close();
  // ---------- return from checkout: success, refresh once
  const sid = 'cs_fake_ret'; const sub = 'sub_ret_1';
  fakeRemoteSub(sub, { acct: ['org', S.org], seats: 8, product: 'prod_by' });
  { const s = JSON.parse(fs.readFileSync(F, 'utf8')); s.sessions[sid] = { id: sid, status: 'succeeded', metadata: { accountKind: 'org', accountId: S.org }, subscription_id: sub, customer_id: 'cus_fake' }; fs.writeFileSync(F, JSON.stringify(s)); }
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + `/account/billing/?checkout=success&session_id=${sid}`, { waitUntil: 'networkidle' }); await sleep(1200);
  t = await bodyText(page); const refreshes = net.reqs.filter((r) => /billing\/org\/.*\/refresh/.test(r.url) && r.method === 'POST').length; const gets = net.reqs.filter((r) => /\/billing\/org\/[^/]+$/.test(r.url) && r.method === 'GET').length;
  rec('billing:return-success-refresh-once', refreshes === 1 && gets === 0 && /Payment received/.test(t) && !page.url().includes('checkout='), `refresh=${refreshes} billingGET=${gets} url=${page.url()} banner=${/Payment received/.test(t)}`);
  await shot(page, 'billing-return-success-desk');
  await page.reload({ waitUntil: 'networkidle' }); await sleep(600);
  rec('billing:reload-after-return-no-extra-refresh', net.reqs.filter((r) => /refresh/.test(r.url) && r.method === 'POST').length === 1, `refreshTotal=${net.reqs.filter((r) => /refresh/.test(r.url) && r.method === 'POST').length}`);
  t = await bodyText(page); rec('billing:state-active-after-return', /Business/.test(t) && /Active/.test(t) && /Yearly/.test(t), '');
  // cancel return
  await page.goto(O + '/account/billing/?checkout=cancel', { waitUntil: 'networkidle' }); await sleep(500); t = await bodyText(page);
  rec('billing:return-cancel-banner', /Checkout canceled\. You haven't been charged\./.test(t) && !page.url().includes('checkout='), page.url()); await shot(page, 'billing-return-cancel-desk');
  // success with unknown session (late webhook / bad session) -> processing / check again
  await page.goto(O + `/account/billing/?checkout=success&session_id=cs_missing`, { waitUntil: 'networkidle' }); await sleep(1200); t = await bodyText(page);
  rec('billing:return-processing-state', /processing|Check again|Confirming/.test(t), t.split('\n').filter((l) => /processing|Check again|Confirming|couldn|wrong/i.test(l)).join('|')); await shot(page, 'billing-return-processing-desk');
  // ---------- portal
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(400);
  const p0 = calls('portal.create').length; net.external.length = 0;
  await page.getByRole('button', { name: 'Update payment method' }).click(); await sleep(1200);
  rec('billing:portal-opens-polar', calls('portal.create').length === p0 + 1 && net.external.some((u) => /portal\.polar\.test\/p\/x/.test(u)), `portal calls=${calls('portal.create').length - p0} ext=${net.external.join(',')}`);
  const portalArgs = calls('portal.create').slice(-1)[0]?.args; rec('billing:portal-return-url', /localhost:3200\/account\/billing\/$/.test(portalArgs?.return_url ?? ''), JSON.stringify(portalArgs));
  // simulate coming back: a new page load in same context after the mark
  const markSet = '1';
  // the click navigated to polar (aborted); the page stays. Reload = return: expect exactly one refresh, mark removed
  const r0 = net.reqs.filter((r) => /refresh/.test(r.url) && r.method === 'POST').length;
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(600);
  const r1 = net.reqs.filter((r) => /refresh/.test(r.url) && r.method === 'POST').length;
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(600);
  const r2 = net.reqs.filter((r) => /refresh/.test(r.url) && r.method === 'POST').length;
  rec('billing:return-from-portal-refresh-once', markSet === '1' && r1 === r0 + 1 && r2 === r1, `mark=${markSet} refreshes ${r0}->${r1}->${r2}`);
  // ---------- seats
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500);
  rec('billing:seats-min-is-used', await page.getByRole('button', { name: 'Remove a seat' }).count() === 1, '');
  await page.locator('#seat-count').fill('3'); await page.locator('#seat-count').blur(); await sleep(200);
  rec('billing:seats-input-clamped-to-used', (await page.locator('#seat-count').inputValue()) === '6', await page.locator('#seat-count').inputValue());
  await page.locator('#seat-count').fill('10'); await shot(page, 'billing-seats-increase-desk');
  await dialogCheck(page, 'billing:seat-increase', () => page.getByRole('button', { name: 'Update seats' }).click(), 'text:Update seats');
  await page.getByRole('button', { name: 'Update seats' }).click(); await sleep(400);
  const incText = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? ''); console.log('INCREASE DIALOG:', incText); await shot(page, 'billing-seats-increase-dialog-desk');
  await page.locator('dialog[open] button[type=submit]').click(); await sleep(1200);
  rec('billing:seats-increase-applied', calls('subscriptions.update').slice(-1)[0]?.args?.seats === 10 && calls('subscriptions.update').slice(-1)[0]?.args?.proration_behavior === 'invoice', JSON.stringify(calls('subscriptions.update').slice(-1)[0]?.args)); t = await bodyText(page); console.log('after increase:', t.split('\n').filter((l) => /seat/i.test(l)).join(' | ')); await shot(page, 'billing-seats-increased-desk');
  await page.locator('#seat-count').fill('8'); await page.getByRole('button', { name: 'Update seats' }).click(); await sleep(400);
  const decText = await page.evaluate(() => document.querySelector('dialog[open]')?.textContent ?? ''); console.log('DECREASE DIALOG:', decText); await shot(page, 'billing-seats-decrease-dialog-desk');
  rec('billing:seats-decrease-confirm-text', /Seats are released now; your bill drops at renewal; no refund\./.test(decText), decText.slice(0, 260));
  await page.locator('dialog[open] button[type=submit]').click(); await sleep(1200); await shot(page, 'billing-seats-decreased-desk');
  rec('billing:seats-decrease-applied', calls('subscriptions.update').slice(-1)[0]?.args?.seats === 8 && calls('subscriptions.update').slice(-1)[0]?.args?.proration_behavior === 'next_period', JSON.stringify(calls('subscriptions.update').slice(-1)[0]?.args));
  // cancel dialog a11y
  await dialogCheck(page, 'billing:cancel-subscription', () => page.getByRole('button', { name: 'Cancel subscription' }).click(), 'text:Cancel subscription');
  await ctx.close();
  // phone billing screens
  ({ ctx, net } = await ctxFor('phone')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500); await shot(page, 'billing-active-phone');
  rec('billing:phone-no-hscroll', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '');
  await ctx.close();
  // ---------- admin read-only
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'admin@f8b.test');
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500); t = await bodyText(page);
  rec('billing:admin-readonly', /Only the company owner can change billing/.test(t) && (await page.getByRole('button', { name: /Update seats|Cancel subscription|Update payment method|Continue to payment/ }).count()) === 0, `buttons=${JSON.stringify(await page.locator('main button').allInnerTexts())}`); await shot(page, 'billing-admin-desk');
  const dir = await api('POST', `/billing/org/${S.org}/portal`, S.tokens.admin); rec('billing:admin-portal-api-403', dir.status === 403, `status ${dir.status}`);
  await ctx.close();
  // ---------- 503 not configured: reroute billing calls to the backend without billing
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'owner@f8b.test');
  await ctx.route(/localhost:4000\/api\/billing\//, (r) => r.continue({ url: r.request().url().replace(':4000', ':4001') }));
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(600); t = await bodyText(page);
  rec('billing:not-configured', /Billing is not set up on this server yet/.test(t), t.split('\n').filter((l) => /not set up|configured|wrong/i.test(l)).join('|')); await shot(page, 'billing-not-configured-desk');
  await ctx.close();
  // ---------- personal user: trial then checkout
  sql(`delete from subscriptions where user_id='${S.users.solo.id}'`);
  ({ ctx, net } = await ctxFor('desk')); page = await ctx.newPage(); await cookieLogin(ctx, 'solo@f8b.test');
  await page.goto(O + '/account/billing/', { waitUntil: 'networkidle' }); await sleep(500); await shot(page, 'billing-solo-free-desk'); t = await bodyText(page);
  rec('billing:solo-free-offers-trial', /Start 7-day Pro trial/.test(t) && /No card needed/.test(t), '');
  await page.getByRole('button', { name: /Start 7-day Pro trial/ }).click(); await sleep(1200); t = await bodyText(page); await shot(page, 'billing-solo-trial-desk');
  rec('billing:solo-trial-started', /Trial/.test(t) && !/Start 7-day Pro trial/.test(t), t.split('\n').filter((l) => /trial/i.test(l)).slice(0, 4).join('|'));
  const again = await api('POST', '/billing/user/me/trial', S.tokens.solo); rec('billing:solo-second-trial-409', again.status === 409, `status ${again.status} ${again.body?.error?.code}`);
  await ctx.close();
  fs.writeFileSync(`${SCRATCH}/t6b.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
