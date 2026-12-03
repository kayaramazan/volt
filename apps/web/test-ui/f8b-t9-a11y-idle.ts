import { ctxFor, cookieLogin, ORIGINS, shot, closeBrowser, rec, results, SCRATCH, sleep, st, setSub, Mode } from './f8b-lib';
import fs from 'node:fs';
const O = ORIGINS.exp;
const AUDIT = () => {
  const out: any = { noName: [] as string[], lowContrast: [] as string[], h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length, nav: document.querySelectorAll('nav').length, lang: document.documentElement.lang, small: [] as string[] };
  const parse = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 1]; const p = m[1]!.split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]; };
  const lum = (r: number, g: number, b: number) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el: Element) => { let e: Element | null = el; let acc = [10, 10, 10]; const layers: number[][] = []; while (e) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3]! > 0) layers.push(c); if (c[3] === 1) break; e = e.parentElement; } let base = [10, 10, 10]; for (const l of layers.reverse()) base = base.map((v, i) => v * (1 - l[3]!) + l[i]! * l[3]!); return base; };
  for (const el of Array.from(document.querySelectorAll('input,select,textarea,button,a[href]'))) {
    const h = el as HTMLElement; if (h.offsetParent === null && getComputedStyle(h).position !== 'fixed') continue;
    const name = (h.getAttribute('aria-label') || (h as any).labels?.[0]?.textContent || h.textContent || h.getAttribute('title') || '').trim();
    const lb = h.getAttribute('aria-labelledby'); const ln = lb ? document.getElementById(lb)?.textContent?.trim() : '';
    if (!name && !ln) out.noName.push(h.outerHTML.slice(0, 90));
    const r = h.getBoundingClientRect(); if ((r.width < 44 || r.height < 44) && r.width > 0 && !(h as HTMLInputElement).type?.match(/radio|checkbox/) && h.tagName !== 'A') out.small.push(`${name.slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const seen = new Set<string>();
  for (const el of Array.from(document.querySelectorAll('p,span,div,li,td,th,label,h1,h2,h3,button,a,caption,dt,dd,small'))) {
    const h = el as HTMLElement; if (!h.childNodes.length) continue; const own = Array.from(h.childNodes).filter((n) => n.nodeType === 3 && (n.textContent ?? '').trim()).length; if (!own) continue;
    if (h.offsetParent === null) continue; const cs = getComputedStyle(h); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const fg = parse(cs.color); const bg = bgOf(h); const a = fg[3]!; const fgm = [0, 1, 2].map((i) => fg[i]! * a + bg[i]! * (1 - a));
    const L1 = lum(fgm[0]!, fgm[1]!, fgm[2]!), L2 = lum(bg[0]!, bg[1]!, bg[2]!); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(cs.fontSize); const bold = +cs.fontWeight >= 700; const need = px >= 24 || (px >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need) { const k = (h.textContent ?? '').trim().slice(0, 30) + ratio.toFixed(2); if (!seen.has(k)) { seen.add(k); out.lowContrast.push(`${ratio.toFixed(2)} (<${need}) "${(h.textContent ?? '').trim().slice(0, 40)}" fg=${cs.color}`); } }
  }
  return out;
};
(async () => {
  const S = st();
  setSub({ org: S.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10, paid: true, interval: 'MONTH' });
  const pages = ['/account/', '/account/members/', '/account/teams/', '/account/billing/', '/account/settings/', '/account/new-company/'];
  const { ctx } = await ctxFor('desk'); await ctx.addInitScript('window.__name=(f)=>f'); await cookieLogin(ctx, 'owner@f8b.test');
  const rows: any[] = [];
  for (const p of pages) {
    const page = await ctx.newPage(); await page.goto(O + p, { waitUntil: 'networkidle' }); await sleep(500);
    const a = await page.evaluate(AUDIT); rows.push({ p, ...a });
    // tab order (first 14 stops)
    const order: string[] = []; await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => { const e = document.activeElement as HTMLElement; const s = getComputedStyle(e); const vis = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none'; return `${(e.getAttribute('aria-label') || e.textContent || e.id || e.tagName).trim().slice(0, 24)}${vis ? '' : ' [NO FOCUS RING]'}`; })); }
    rows[rows.length - 1].tab = order;
    await page.close();
  }
  for (const r of rows) { console.log('\n#', r.p, 'h1', r.h1, 'main', r.main, 'nav', r.nav, 'lang', r.lang); console.log(' noName', r.noName.length, r.noName.slice(0, 3)); console.log(' contrast', r.lowContrast.length, r.lowContrast.slice(0, 6)); console.log(' <44px', r.small.slice(0, 6)); console.log(' tab', r.tab.join(' > ')); }
  fs.writeFileSync(`${SCRATCH}/a11y.json`, JSON.stringify(rows, null, 1));
  // idle 60 s on every page at once: count requests and timers
  const pgs = [] as any[];
  const { ctx: c2, net } = await ctxFor('desk'); await c2.addInitScript('window.__name=(f)=>f'); await cookieLogin(c2, 'owner@f8b.test');
  await c2.addInitScript(() => { const w = window as any; w.__timers = []; for (const n of ['setInterval', 'setTimeout']) { const o = w[n].bind(w); w[n] = (f: any, ms?: number, ...r: any[]) => { if ((ms ?? 0) >= 1000 || n === 'setInterval') w.__timers.push(`${n}:${ms}`); return o(f, ms, ...r); }; } });
  for (const p of pages) { const pg = await c2.newPage(); await pg.goto(O + p, { waitUntil: 'networkidle' }); pgs.push(pg); }
  await sleep(1000); const before = net.reqs.length; await sleep(60000); const after = net.reqs.length;
  const timers = await Promise.all(pgs.map(async (pg) => ({ p: new URL(pg.url()).pathname, t: await pg.evaluate(() => (window as any).__timers) })));
  rec('idle:no-requests-in-60s-all-account-pages', after === before, `requests during 60 s on 6 open pages: ${after - before}; ${net.reqs.slice(before).map((r) => r.url).join(',')}`);
  console.log('timers >=1s or intervals:', JSON.stringify(timers));
  rec('idle:no-long-timers-or-intervals', timers.every((x) => x.t.length === 0), JSON.stringify(timers.filter((x) => x.t.length)));
  await closeBrowser(); fs.writeFileSync(`${SCRATCH}/t9.json`, JSON.stringify(results, null, 1)); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
