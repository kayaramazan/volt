import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, sql } from './f8b-lib';
import fs from 'node:fs';
(async () => {
  for (const mode of (process.env.MODES ?? 'exp,dev').split(',') as ('exp' | 'dev')[]) {
    const base = ORIGINS[mode]; const st = Date.now();
    const bizCta = async (page: any) => { await page.goto(base + '/pricing/', { waitUntil: 'networkidle' }); await page.getByRole('link', { name: /start 7-day trial/i }).last().click(); await page.waitForLoadState('networkidle'); await sleep(1500); };
    // A new visitor, Business
    let c = await ctxFor('desk'); let p = await c.ctx.newPage(); await bizCta(p);
    rec(`${mode}:cta-business:new-visitor-lands-signup`, p.url().startsWith(base + '/signup/') && /plan=business/.test(p.url()), p.url()); await shot(p, `r2-${mode}-business-signup`);
    await p.getByLabel('Name').fill('Biz Person'); await p.getByLabel('Email').fill(`biz${mode}${st}@f8b.test`); await p.getByLabel('Password').fill('password123'); await p.getByRole('button', { name: 'Create account' }).click();
    await p.waitForURL(/new-company/, { timeout: 10000 }).catch(() => {}); await sleep(1000);
    rec(`${mode}:cta-business:new-visitor-then-create-company`, /new-company/.test(p.url()), p.url()); await shot(p, `r2-${mode}-business-newcompany`);
    await p.getByLabel('Company name').fill(`Biz Co ${mode}`); await p.locator('main button[type=submit]').click(); await p.waitForURL(/account\/billing/, { timeout: 10000 }).catch(() => {}); await sleep(1200);
    const t = await bodyText(p); rec(`${mode}:cta-business:then-billing-business-trial`, /\/account\/billing\/$/.test(p.url()) && /Business/.test(t) && /Trial/.test(t), p.url() + ' | ' + t.split('\n').filter((l) => /Business|Trial/.test(l)).slice(0, 3).join('|')); await shot(p, `r2-${mode}-business-billing`);
    await c.ctx.close();
    // B signed-in owner
    c = await ctxFor('desk'); await cookieLogin(c.ctx, 'owner@f8b.test'); p = await c.ctx.newPage(); await bizCta(p);
    rec(`${mode}:cta-business:signed-in-owner`, /\/account\/billing\/$/.test(p.url()), p.url()); await shot(p, `r2-${mode}-business-owner`); await c.ctx.close();
    // C signed-in user without company
    c = await ctxFor('desk'); await cookieLogin(c.ctx, 'fresh@f8b.test'); p = await c.ctx.newPage(); await bizCta(p);
    rec(`${mode}:cta-business:signed-in-no-company`, /new-company/.test(p.url()), p.url()); await shot(p, `r2-${mode}-business-nocompany`); await c.ctx.close();
    // D Pro CTA, new visitor + signed-in
    c = await ctxFor('desk'); p = await c.ctx.newPage(); await p.goto(base + '/pricing/', { waitUntil: 'networkidle' }); await p.getByRole('link', { name: /start 7-day trial/i }).first().click(); await sleep(1500);
    rec(`${mode}:cta-pro:new-visitor`, p.url() === base + '/signup/?next=/account/billing/', p.url());
    await p.getByLabel('Name').fill('Pro Person'); await p.getByLabel('Email').fill(`pro${mode}${st}@f8b.test`); await p.getByLabel('Password').fill('password123'); await p.getByRole('button', { name: 'Create account' }).click(); await p.waitForURL(/account\/billing/, { timeout: 10000 }).catch(() => {}); await sleep(1200);
    const t2 = await bodyText(p); rec(`${mode}:cta-pro:billing-offers-pro-trial`, /Start 7-day Pro trial/.test(t2), p.url()); await shot(p, `r2-${mode}-pro-billing`);
    await p.goto(base + '/pricing/', { waitUntil: 'networkidle' }); await p.getByRole('link', { name: /start 7-day trial/i }).first().click(); await sleep(2000);
    rec(`${mode}:cta-pro:signed-in`, /\/account\/billing\/$/.test(p.url()), p.url()); await c.ctx.close();
  }
  fs.writeFileSync(`${SCRATCH}/t11.json`, JSON.stringify(results, null, 1)); await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
