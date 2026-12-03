import { ctxFor, ORIGINS, shot, rec, bodyText, closeBrowser, results, SCRATCH, PW, sleep, type Mode } from './f8b-lib';
import fs from 'node:fs';
const PAYLOADS = ['//evil.example', 'https://evil.example', '/\\evil.example', '%2F%2Fevil.example', '/%5Cevil.example', '///evil.example', '\\/\\/evil.example', '/account/../../evil.example', '/account/\\evil.example', 'javascript:alert(1)', '/accountevil', '/account@evil.example', 'http:evil.example', '%2f%5cevil.example', ' //evil.example', '/account//evil.example', '/signup/'];
(async () => {
  for (const mode of ['dev', 'exp'] as Mode[]) {
    for (const vp of ['desk', 'phone'] as const) {
      const { ctx, net } = await ctxFor(vp);
      const page = await ctx.newPage();
      for (const [route, nm] of [['/signin/', 'signin'], ['/signup/', 'signup'], ['/forgot-password/', 'forgot']] as const) {
        await page.goto(ORIGINS[mode] + route, { waitUntil: 'networkidle' });
        await shot(page, `${mode}-${nm}-${vp}`);
        if (vp === 'desk') fs.writeFileSync(`${SCRATCH}/${mode}-${nm}.txt`, await bodyText(page));
      }
      if (vp === 'desk') {
        // signin: wrong password / unknown user -> same message; role=alert
        await page.goto(ORIGINS[mode] + '/signin/', { waitUntil: 'networkidle' });
        await page.getByLabel('Email').fill('owner@f8b.test'); await page.getByLabel('Password').fill('wrongpass1');
        await page.getByRole('button', { name: 'Sign in' }).click(); await sleep(1200);
        const al = await page.locator('[role=alert]').allInnerTexts();
        rec(`${mode}:signin-wrong-password`, al.some((t) => /incorrect email or password/i.test(t)), JSON.stringify(al));
        await shot(page, `${mode}-signin-error-desk`);
        await page.getByLabel('Email').fill('nobody@f8b.test'); await page.getByRole('button', { name: 'Sign in' }).click(); await sleep(1000);
        const al2 = await page.locator('[role=alert]').allInnerTexts();
        rec(`${mode}:signin-unknown-user-same-message`, al2.join() === al.join(), JSON.stringify(al2));
        // empty submit -> native validation (no request)
        const before = net.reqs.length;
        await page.getByLabel('Email').fill(''); await page.getByRole('button', { name: 'Sign in' }).click(); await sleep(300);
        rec(`${mode}:signin-empty-no-request`, net.reqs.length === before, 'native required validation; message=' + (await page.getByLabel('Email').evaluate((e: HTMLInputElement) => e.validationMessage)));
        // signup validation
        await page.goto(ORIGINS[mode] + '/signup/', { waitUntil: 'networkidle' });
        console.log('signup labels', await page.locator('label').allInnerTexts());
        // forgot password: unknown & known email -> identical neutral text
        await page.goto(ORIGINS[mode] + '/forgot-password/', { waitUntil: 'networkidle' });
        await page.getByLabel('Email').fill('nobody@f8b.test'); await page.getByRole('button', { name: /send|reset/i }).click(); await sleep(1500);
        const f1 = await bodyText(page); await shot(page, `${mode}-forgot-sent-desk`);
        await page.goto(ORIGINS[mode] + '/forgot-password/', { waitUntil: 'networkidle' });
        await page.getByLabel('Email').fill('owner@f8b.test'); await page.getByRole('button', { name: /send|reset/i }).click(); await sleep(1500);
        const f2 = await bodyText(page);
        rec(`${mode}:forgot-neutral`, f1 === f2 && /check|sent|if an account/i.test(f1), f1.split('\n').filter(Boolean).slice(-6).join(' | '));
      }
      if (vp === 'phone') {
        const ov = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        rec(`${mode}:phone-no-hscroll-auth`, !ov, '');
      }
      console.log(mode, vp, 'msgs', net.msgs.slice(0, 5), 'ext', net.external);
      await ctx.close();
    }
    // next payloads via the form
    const { ctx, net } = await ctxFor('desk');
    const page = await ctx.newPage();
    const bad: string[] = [];
    for (const p of PAYLOADS) {
      await ctx.clearCookies();
      await page.goto(ORIGINS[mode] + '/signin/?next=' + (p.startsWith('%') || p.includes('%') ? p : encodeURIComponent(p)), { waitUntil: 'networkidle' });
      await page.getByLabel('Email').fill('owner@f8b.test'); await page.getByLabel('Password').fill(PW);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 8000 }).catch(() => {});
      await sleep(500);
      const u = new URL(page.url());
      const ok = u.origin === ORIGINS[mode] && (u.pathname.startsWith('/account/') || p === '/signup/' && u.pathname.startsWith('/account/'));
      if (!ok) bad.push(`${p} -> ${page.url()}`);
      console.log('  payload', JSON.stringify(p), '->', page.url());
    }
    rec(`${mode}:next-open-redirect-form`, bad.length === 0 && net.external.length === 0, bad.join('; ') + ' ext=' + net.external.join(','));
    // already signed in + next payload (auto redirect path)
    const bad2: string[] = [];
    for (const p of PAYLOADS) {
      await page.goto(ORIGINS[mode] + '/signin/?next=' + (p.includes('%') ? p : encodeURIComponent(p)), { waitUntil: 'load' });
      await sleep(1500);
      const u = new URL(page.url());
      if (!(u.origin === ORIGINS[mode] && u.pathname.startsWith('/account/'))) bad2.push(`${p} -> ${page.url()}`);
    }
    rec(`${mode}:next-open-redirect-autologin`, bad2.length === 0 && net.external.length === 0, bad2.join('; '));
    // legit next honoured
    await page.goto(ORIGINS[mode] + '/signin/?next=/account/billing/', { waitUntil: 'load' }); await sleep(1500);
    rec(`${mode}:next-legit`, new URL(page.url()).pathname === '/account/billing/', page.url());
    await ctx.close();
  }
  fs.writeFileSync(`${SCRATCH}/t2.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
