import { ctxFor, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, sql } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
(async () => {
  const stamp = Date.now(); let t = '';
  for (const mode of (process.env.MODES ?? 'exp,dev').split(',') as ('exp' | 'dev')[]) {
    const base = ORIGINS[mode];
    const { ctx, net } = await ctxFor('desk'); const page = await ctx.newPage();
    // pricing CTA -> signup keeps next
    await page.goto(base + '/pricing/', { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: /start 7-day trial/i }).first().click(); await page.waitForURL(/signup/, { timeout: 8000 });
    rec(`${mode}:signup:cta-url`, page.url() === base + '/signup/?next=/account/billing/', page.url());
    t = await page.locator('a', { hasText: 'Sign in' }).last().getAttribute('href') ?? ''; rec(`${mode}:signup:signin-link-keeps-next`, /signin\/\?next=/.test(t), t);
    await shot(page, `${mode}-signup-from-pricing-desk`);
    // validation
    await page.getByLabel('Name').fill('Neo Newbie'); await page.getByLabel('Email').fill(`neo${mode}${stamp}@f8b.test`); await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click(); await sleep(400);
    rec(`${mode}:signup:short-password-blocked`, /\/signup\//.test(page.url()), `msg=${await page.getByLabel('Password').evaluate((e: HTMLInputElement) => e.validationMessage)}`);
    await page.getByLabel('Password').fill('password123'); await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL(/account\/billing/, { timeout: 10000 }).catch(() => {}); await sleep(1200);
    rec(`${mode}:signup:lands-on-billing`, page.url() === base + '/account/billing/', page.url());
    t = await bodyText(page); rec(`${mode}:signup:billing-offers-trial`, /Start 7-day Pro trial/.test(t), t.split('\n').filter((l) => /trial|Plans/i.test(l)).slice(0, 3).join('|')); await shot(page, `${mode}-signup-lands-billing-desk`);
    // start trial
    await page.getByRole('button', { name: /Start 7-day Pro trial/ }).click(); await sleep(1200); t = await bodyText(page);
    rec(`${mode}:signup:trial-started`, /Trial/.test(t), ''); await shot(page, `${mode}-signup-trial-desk`);
    // duplicate email
    const c2 = await ctxFor('desk'); const p2 = await c2.ctx.newPage(); await p2.goto(base + '/signup/?next=/account/billing/', { waitUntil: 'networkidle' });
    await p2.getByLabel('Name').fill('Neo Dup'); await p2.getByLabel('Email').fill(`neo${mode}${stamp}@f8b.test`); await p2.getByLabel('Password').fill('password123'); await p2.getByRole('button', { name: 'Create account' }).click(); await sleep(1200);
    const al = await p2.locator('[role=alert]').allInnerTexts(); rec(`${mode}:signup:duplicate-email`, al.some((x) => /already|account/i.test(x)), JSON.stringify(al)); await shot(p2, `${mode}-signup-duplicate-desk`);
    // open-redirect on signup next
    for (const nx of ['//evil.example', 'https://evil.example', '/\\evil.example']) {
      const c3 = await ctxFor('desk'); const p3 = await c3.ctx.newPage(); await p3.goto(base + '/signup/?next=' + encodeURIComponent(nx), { waitUntil: 'networkidle' });
      await p3.getByLabel('Name').fill('Evil Test'); await p3.getByLabel('Email').fill(`evil${mode}${Math.floor(Math.random() * 1e9)}@f8b.test`); await p3.getByLabel('Password').fill('password123'); await p3.getByRole('button', { name: 'Create account' }).click(); await sleep(3000);
      rec(`${mode}:signup:next-open-redirect:${nx}`, new URL(p3.url()).origin === base && new URL(p3.url()).pathname.startsWith('/account/') && c3.net.external.length === 0, p3.url()); await c3.ctx.close();
    }
    // unverified user (fresh email, mail on): company create -> invite
    await page.goto(base + '/account/new-company/', { waitUntil: 'networkidle' }); await sleep(500); await shot(page, `${mode}-new-company-desk`);
    await page.getByLabel('Company name').fill(`Neo Co ${mode}`); await page.locator('main button[type=submit]').click(); await sleep(1500); t = await bodyText(page);
    rec(`${mode}:newcompany:created`, /is ready\. Your Business trial has started/.test(t) || /Neo Co/.test(t), t.split('\n').filter((l) => /ready|trial/i.test(l)).slice(0, 2).join('|')); await shot(page, `${mode}-new-company-created-desk`);
    await page.goto(base + '/account/members/', { waitUntil: 'networkidle' }); await sleep(500);
    await page.getByLabel('Invite by email').fill('someone@f8b.test'); await page.getByRole('button', { name: 'Send invite' }).click(); await sleep(1200);
    const al2 = await page.locator('[role=alert]').allInnerTexts(); rec(`${mode}:unverified-owner-invite-message`, al2.some((x) => x.trim().length > 0), JSON.stringify(al2)); await shot(page, `${mode}-unverified-invite-desk`);
    await ctx.close();
  }
  fs.writeFileSync(`${SCRATCH}/t10.json`, JSON.stringify(results, null, 1)); await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
