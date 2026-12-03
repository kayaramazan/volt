// Every page as owner/admin/member/solo/guest(no company)/fresh: text dump + screenshots, nav items, direct URL to hidden pages.
import { ctxFor, cookieLogin, ORIGINS, shot, bodyText, closeBrowser, rec, results, SCRATCH, sleep, type Mode, type Vp } from './f8b-lib';
import fs from 'node:fs';
const PAGES = ['/account/', '/account/members/', '/account/teams/', '/account/billing/', '/account/settings/', '/account/new-company/'];
const WHO = ['owner', 'admin', 'member', 'solo'];
const EXPECT: Record<string, string[]> = { owner: ['Overview', 'Members', 'Teams', 'Billing', 'Settings'], admin: ['Overview', 'Members', 'Teams', 'Billing', 'Settings'], member: ['Overview', 'Teams'], solo: ['Overview', 'Billing'] };
(async () => {
  const out: Record<string, string> = {};
  for (const mode of (process.env.MODES ?? 'exp,dev').split(',') as Mode[]) for (const vp of (mode === 'exp' ? ['desk', 'phone'] : ['desk']) as Vp[]) for (const who of WHO) {
    const { ctx, net } = await ctxFor(vp); const page = await ctx.newPage();
    const st = await cookieLogin(ctx, `${who}@f8b.test`); if (st !== 200 && st !== 201) { rec(`${mode}:${who}:login`, false, String(st)); await ctx.close(); continue; }
    for (const p of PAGES) {
      await page.goto(ORIGINS[mode] + p, { waitUntil: 'networkidle' }); await sleep(500);
      const t = await bodyText(page); out[`${mode}-${vp}-${who}-${p}`] = t;
      const nm = `${mode}-${vp}-${who}-${p.replace(/\W+/g, '_')}`;
      await shot(page, nm);
      if (p === '/account/') {
        const nav = await page.locator('nav a').allInnerTexts();
        rec(`${mode}:${vp}:${who}:nav`, JSON.stringify(nav.filter((x) => EXPECT[who].includes(x.trim())).map((x) => x.trim())) === JSON.stringify(EXPECT[who]) && nav.map(x=>x.trim()).filter((x) => ['Members','Teams','Billing','Settings','Overview'].includes(x)).length === EXPECT[who].length, JSON.stringify(nav));
      }
    }
    if (vp === 'phone') rec(`${mode}:${who}:phone-no-hscroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '');
    const ex = net.msgs.filter((m) => !/Failed to load resource.*(40[134])/.test(m));
    if (ex.length) console.log(mode, vp, who, 'console', ex.slice(0, 4));
    if (net.external.length) rec(`${mode}:${who}:external`, false, net.external.join());
    await ctx.close();
  }
  fs.writeFileSync(`${SCRATCH}/roles-text.json`, JSON.stringify(out, null, 1));
  fs.writeFileSync(`${SCRATCH}/t3.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
