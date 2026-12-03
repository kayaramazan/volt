// Frame guard: a page on another origin (127.0.0.1:3300) frames the account pages.
import http from 'node:http';
import { ctxFor, cookieLogin, ORIGINS, shot, closeBrowser, rec, results, SCRATCH, sleep } from './f8b-lib';
import fs from 'node:fs';
(async () => {
  let target = '';
  const srv = http.createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<iframe id=f src="${target}" style="width:1000px;height:700px"></iframe>`); }).listen(3300, '127.0.0.1');
  for (const framed of [ORIGINS.exp + '/account/', ORIGINS.exp + '/signin/', ORIGINS.exp + '/signup/', ORIGINS.exp + '/forgot-password/', ORIGINS.dev + '/account/', ORIGINS.dev + '/signin/', ORIGINS.dev + '/signup/', ORIGINS.dev + '/forgot-password/', ORIGINS.exp + '/pricing/']) {
    target = framed; const { ctx, net } = await ctxFor('desk'); await cookieLogin(ctx, 'owner@f8b.test');
    const page = await ctx.newPage(); const before = net.reqs.length; await page.goto('http://127.0.0.1:3300/x.html'); await sleep(2500);
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    const f = frames[0]; let txt = '(none)'; if (f) { txt = f.url().startsWith('chrome-error') ? '(browser blocked frame)' : await f.evaluate(() => document.body?.innerText ?? '').catch(() => '(inaccessible)'); }
    const api4 = net.reqs.slice(before).filter((r) => /:4000|:4001/.test(r.url)).length;
    const route = framed.replace(/^https?:\/\/[^/]+/, '');
    const marketing = route === '/pricing/';
    rec(`frame:${framed.includes('3200') ? 'exp' : 'dev'}:${route}`, marketing ? true : (txt.trim() === '' || txt === '(browser blocked frame)') && api4 === 0, `frameUrl=${f?.url()} text=${JSON.stringify(txt.slice(0, 60))} apiCalls=${api4}`);
    await shot(page, `frame-${framed.includes('3200') ? 'exp' : 'dev'}-${route.replace(/\W/g, '')}`); await ctx.close();
  }
  srv.close(); fs.writeFileSync(`${SCRATCH}/t8b.json`, JSON.stringify(results, null, 1));
  await closeBrowser(); process.exit(0);
})().catch(async (e) => { console.error(e); await closeBrowser(); process.exit(1); });
