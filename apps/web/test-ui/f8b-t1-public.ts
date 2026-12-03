import { ctxFor, ORIGINS, shot, rec, bodyText, closeBrowser, results, SCRATCH, type Mode } from './f8b-lib';
import fs from 'node:fs';
(async () => {
  for (const mode of ['dev', 'exp'] as Mode[]) {
    const { ctx, net } = await ctxFor('desk');
    const page = await ctx.newPage();
    // Home: no account code, no API calls
    await page.goto(ORIGINS[mode] + '/', { waitUntil: 'networkidle' });
    const home = net.reqs.map((r) => r.url);
    const acct = home.filter((u) => /account|\/api\/|:4000/.test(u));
    rec(`${mode}:home-no-account-requests`, acct.length === 0, acct.join(' '));
    const scripts = await page.evaluate(() => [...document.scripts].map((s) => s.src));
    rec(`${mode}:home-script-count`, true, `${scripts.length} scripts`);
    const signin = page.getByRole('link', { name: /sign in/i }).first();
    rec(`${mode}:header-signin-link`, (await signin.count()) > 0 && /\/signin\/$/.test((await signin.getAttribute('href')) ?? ''), String(await signin.getAttribute('href')));
    await shot(page, `${mode}-home-desk`);
    const icon = await ctx.request.get(ORIGINS[mode] + '/icon.png');
    rec(`${mode}:icon-png`, icon.status() === 200, `status ${icon.status()}`);
    // Pricing
    await page.goto(ORIGINS[mode] + '/pricing/', { waitUntil: 'networkidle' });
    const t = await bodyText(page);
    fs.writeFileSync(`${SCRATCH}/${mode}-pricing.txt`, t);
    const ctas = await page.locator('a', { hasText: /start .*trial/i }).evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')));
    rec(`${mode}:pricing-cta-hrefs`, ctas.length >= 2 && ctas.every((h) => h === '/signup/?next=/account/billing/'), JSON.stringify(ctas));
    rec(`${mode}:pricing-faq`, /How does the trial work\?/.test(t) && /per-seat billing/.test(t) && /more than one company/.test(t), '');
    await shot(page, `${mode}-pricing-desk`);
    console.log('msgs', net.msgs.slice(0, 5));
    console.log('external', net.external);
    await ctx.close();
  }
  fs.writeFileSync(`${SCRATCH}/t1.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
