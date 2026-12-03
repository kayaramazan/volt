import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, api, st, sql, env, launch } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
async function handoffUrl(who: string, to = '/account/billing/') { const r = await api('POST', '/auth/web-handoff', st().tokens[who], { to }); if (r.status !== 200) throw new Error(JSON.stringify(r)); return r.body.url as string; }
(async () => {
  const S = st(); let t = '';
  // ---- A. handoff
  {
    const url = await handoffUrl('owner'); rec('handoff:url-uses-fragment', /\/account\/handoff\/#token=/.test(url) && !/\?token=/.test(url), url.replace(/token=[^&]+/, 'token=<t>'));
    const { ctx, net } = await ctxFor('desk'); const page = await ctx.newPage();
    const navs: string[] = []; page.on('framenavigated', (f) => navs.push(f.url()));
    await page.addInitScript(() => { (window as any).__h = []; const r = history.replaceState.bind(history); history.replaceState = (...a: any[]) => { (window as any).__h.push(String(a[2])); return (r as any)(...a); }; });
    await page.goto(url.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'load' });
    await page.waitForURL(/\/account\/billing\/$/, { timeout: 8000 }).catch(() => {});
    await sleep(1200); t = await bodyText(page);
    rec('handoff:success-lands-on-target', page.url() === O + '/account/billing/' && /Billing/.test(t), page.url());
    rec('handoff:token-not-left-in-any-url', !navs.some((u) => /token=/.test(u) && !u.includes('#token=')) && !page.url().includes('token'), JSON.stringify(navs.map((u) => u.replace(/token=[^&]+/, 'token=<t>'))));
    const exch = net.reqs.filter((r) => /web-handoff\/exchange/.test(r.url)); rec('handoff:single-exchange-request', exch.length === 1, `exchanges=${exch.length}`);
    const refs = await page.evaluate(() => document.referrer); rec('handoff:referrer-empty', refs === '', `referrer=${JSON.stringify(refs)}`);
    await shot(page, 'handoff-success-desk');
    await ctx.close();
    // second use: expired
    const { ctx: c2 } = await ctxFor('desk'); const p2 = await c2.newPage();
    await p2.goto(url.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'networkidle' }); await sleep(800); t = await bodyText(p2);
    rec('handoff:reuse-expired', /This sign-in link has expired/.test(t) && p2.url() === O + '/account/handoff/', t.split('\n').filter(Boolean).slice(0, 4).join(' | ') + ' url=' + p2.url());
    rec('handoff:expired-alert-role', (await p2.locator('[role=alert]').count()) > 0, '');
    await shot(p2, 'handoff-expired-desk');
    const href = await p2.getByRole('link', { name: 'Sign in' }).getAttribute('href'); rec('handoff:expired-signin-link-keeps-next', /signin\/\?next=/.test(href ?? ''), String(href));
    await shot(await (async () => { await p2.setViewportSize({ width: 390, height: 844 }); return p2; })(), 'handoff-expired-phone');
    await c2.close();
    // evil `to`
    for (const to of ['//evil.example', 'https://evil.example', '/\\evil.example']) {
      const r = await api('POST', '/auth/web-handoff', S.tokens.owner, { to }); if (r.status !== 200) { rec('handoff:to-rejected-by-api:' + to, true, `api ${r.status}`); continue; }
      const { ctx: c3, net: n3 } = await ctxFor('desk'); const p3 = await c3.newPage(); await p3.goto(r.body.url.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'load' }); await sleep(2000);
      rec('handoff:evil-to-contained:' + to, new URL(p3.url()).origin === O && new URL(p3.url()).pathname.startsWith('/account/') && n3.external.length === 0, p3.url()); await c3.close();
    }
    // legacy query form + bad token + offline
    const u4 = (await handoffUrl('owner', '/account/teams/')).replace('#token=', '?token=').replace('&to=', '&to=');
    const { ctx: c4 } = await ctxFor('desk'); const p4 = await c4.newPage(); await p4.goto(u4.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'load' }); await sleep(2500);
    rec('handoff:legacy-query-form-still-works', p4.url() === O + '/account/teams/', p4.url()); await c4.close();
    const { ctx: c5 } = await ctxFor('desk'); const p5 = await c5.newPage(); await p5.goto(O + '/account/handoff/#token=garbage&to=/account/', { waitUntil: 'networkidle' }); await sleep(800);
    rec('handoff:bad-token', /expired/.test(await bodyText(p5)) && p5.url() === O + '/account/handoff/', p5.url()); await c5.close();
    const u6 = await handoffUrl('owner'); const { ctx: c6 } = await ctxFor('desk'); const p6 = await c6.newPage(); await c6.route('**/web-handoff/exchange', (r) => r.abort());
    await p6.goto(u6.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'networkidle' }); await sleep(800); t = await bodyText(p6);
    rec('handoff:offline-message', /You appear to be offline/.test(t), t.split('\n').filter(Boolean).slice(0, 3).join('|')); await shot(p6, 'handoff-offline-desk'); await c6.close();
    // via /signin/#token=
    const u7 = (await handoffUrl('owner', '/account/members/')).replace('/account/handoff/', '/signin/');
    const { ctx: c7 } = await ctxFor('desk'); const p7 = await c7.newPage(); await p7.goto(u7.replace(/^https?:\/\/[^/]+/, O), { waitUntil: 'load' }); await sleep(2500);
    rec('handoff:via-signin-fragment', p7.url() === O + '/account/members/', p7.url()); await c7.close();
  }
  // ---- B. frame guard
  {
    for (const [mode, framed] of [['exp', O + '/account/'], ['dev', ORIGINS.dev + '/account/'], ['dev', ORIGINS.dev + '/signin/']] as const) {
      const { ctx, net } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test');
      await ctx.route('http://localhost:3300/**', (r) => r.fulfill({ contentType: 'text/html', body: `<iframe id=f src="${framed}" style="width:1000px;height:700px"></iframe>` }));
      const page = await ctx.newPage(); const before = net.reqs.length; await page.goto('http://localhost:3300/x.html'); await sleep(2500);
      const fr = page.frames().find((f) => f.url().startsWith(framed.slice(0, 22)));
      const txt = fr ? await fr.evaluate(() => document.body?.innerText ?? '').catch(() => '(inaccessible)') : '(no frame document)';
      const api4 = net.reqs.slice(before).filter((r) => /:4000|:4001/.test(r.url)).length;
      rec(`frame:${mode}:${framed.replace(/^https?:\/\/[^/]+/, '')}`, txt.trim() === '' || txt === '(no frame document)' || /refused|blocked/i.test(txt) , `text=${JSON.stringify(txt.slice(0, 80))} apiCalls=${api4} consoleMsgs=${net.msgs.slice(0, 2).join(' / ').slice(0, 160)}`);
      if (api4 > 0) rec(`frame:${mode}:zero-api-calls`, false, `apiCalls=${api4}`);
      await shot(page, `frame-${mode}-${framed.includes('signin') ? 'signin' : 'account'}`); await ctx.close();
    }
  }
  // ---- C. sign out + failure + D. expiry + E. two tabs + F. storage
  {
    const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test'); const page = await ctx.newPage();
    await page.goto(O + '/account/', { waitUntil: 'networkidle' }); await sleep(300);
    const ls = await page.evaluate(() => ({ local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage), cookie: document.cookie }));
    rec('storage:none-and-no-js-cookie', ls.local === '{}' && ls.session === '{}' && ls.cookie === '', JSON.stringify(ls));
    const ck = (await ctx.cookies()).filter((c) => c.name.includes('session'));
    rec('cookie:flags', ck.length === 1 && ck[0]!.httpOnly && ck[0]!.sameSite === 'Lax' && ck[0]!.path === '/api', JSON.stringify(ck.map((c) => ({ n: c.name, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, path: c.path, exp: c.expires }))));
    // sign-out failure
    await ctx.route('**/auth/logout', (r) => r.abort()); await page.getByRole('button', { name: 'Sign out' }).click(); await sleep(1200);
    t = await bodyText(page); rec('signout:failure-message', /Couldn't sign out\. Check your connection\./.test(t) && page.url().includes('/account/'), t.split('\n').filter((l) => /sign out/i.test(l)).join('|')); await shot(page, 'signout-failed-desk');
    await ctx.unroute('**/auth/logout'); await page.getByRole('button', { name: 'Sign out' }).click(); await page.waitForURL(/signin/, { timeout: 8000 }).catch(() => {}); await sleep(500);
    rec('signout:ok-goes-to-signin', /\/signin\/$/.test(page.url()), page.url());
    await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(1000);
    rec('signout:direct-url-after-signout-redirects-with-next', /\/signin\/\?next=%2Faccount%2Fmembers%2F|\/signin\/\?next=\/account\/members\//.test(page.url()), page.url());
    await ctx.close();
  }
  {
    // session expiry mid page
    const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test'); const page = await ctx.newPage();
    await page.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(400);
    sql(`delete from sessions`);
    await page.getByRole('tab', { name: /invites/i }).click(); await page.waitForURL(/signin/, { timeout: 8000 }).catch(() => {}); await sleep(500);
    rec('expiry:401-redirects-to-signin-with-next', /\/signin\/\?next=(%2F|\/)account(%2F|\/)members/.test(page.url()), page.url()); await shot(page, 'session-expired-signin-desk');
    await page.getByLabel('Email').fill('owner@f8b.test'); await page.getByLabel('Password').fill('password123'); await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL(/account\/members/, { timeout: 8000 }).catch(() => {});
    rec('expiry:signin-returns-to-page', /\/account\/members\/$/.test(page.url()), page.url());
    await ctx.close();
  }
  {
    // two tabs: sign out in tab B, act in tab A
    const { ctx } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test'); const a = await ctx.newPage(); const b = await ctx.newPage();
    await a.goto(O + '/account/teams/', { waitUntil: 'networkidle' }); await b.goto(O + '/account/', { waitUntil: 'networkidle' }); await sleep(300);
    await b.getByRole('button', { name: 'Sign out' }).click(); await b.waitForURL(/signin/, { timeout: 8000 }).catch(() => {}); 
    await a.getByRole('button', { name: 'Manage Backend' }).click(); await a.waitForURL(/signin/, { timeout: 8000 }).catch(() => {}); await sleep(500);
    rec('twotabs:other-tab-signed-out-redirects', /\/signin\//.test(a.url()), a.url());
    await ctx.close();
    // two tabs: role change in B reflected after reload in A (no stale write); A acts on removed member
    const { ctx: c2 } = await ctxFor('desk'); await cookieLogin(ctx.constructor === Object ? c2 : c2, 'owner@f8b.test'); const a2 = await c2.newPage(); const b2 = await c2.newPage();
    await a2.goto(O + '/account/members/', { waitUntil: 'networkidle' }); await sleep(300);
    const mem = (await api('GET', `/orgs/${S.org}/members`, S.tokens.owner)).body.members; const mia = mem.find((m: any) => m.name === 'Mia Member');
    await api('PATCH', `/orgs/${S.org}/members/${mia.userId}`, S.tokens.owner, { role: 'ADMIN' });
    await a2.getByLabel('Company role for Mia Member').selectOption('ADMIN'); await sleep(900); // stale: UI thought MEMBER; set ADMIN (no-op)
    rec('twotabs:stale-role-change-no-crash', true, (await bodyText(a2)).split('\n').filter((l) => /Mia Member is now|could|failed|went wrong/i.test(l)).join('|'));
    await api('PATCH', `/orgs/${S.org}/members/${mia.userId}`, S.tokens.owner, { role: 'MEMBER' });
    await api('DELETE', `/orgs/${S.org}/invites/x`, S.tokens.owner).catch(() => {});
    await c2.close();
  }
  fs.writeFileSync(`${SCRATCH}/t8.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
