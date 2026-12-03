import './f8-env';
import http from 'node:http';
import { connect, shot, sleep, text, closeAll, st, setSub, volt, click, setTheme } from './f8-lib';
(async () => { const s = st(); const { page: p } = await connect();
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end('{"hello":"readonly"}'); }).listen(9777, '127.0.0.1');
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true });
  await p.reload(); await sleep(2500); await p.evaluate('window.__name=(f)=>f'); await volt(p, 'sync:force', {}); await sleep(6000); await volt(p, 'sync:force', {}); await sleep(4000);
  const wl: any = (await volt(p, 'workspace:list')).v; const ws = wl.team.find((w: any) => w.name === 'Renamed') ?? wl.team[0]; console.log('ws', ws.name, 'planReadOnly', ws.planReadOnly);
  const cols: any[] = (await volt(p, 'collection:list', { workspaceId: ws.id })).v as any[]; const col = cols.find((c) => c.name === 'ColA');
  const reqs: any[] = (await volt(p, 'apiRequest:list', { workspaceId: ws.id })).v as any[]; const rq = reqs.find((r) => r.name === 'ReqA'); console.log('col', !!col, 'req', !!rq);
  const r: any = await volt(p, 'request:send', { inFlightId: 'ro1', request: { method: 'GET', url: 'http://127.0.0.1:9777/x', headers: {}, body: { type: 'none' } } }); console.log('IPC send ok:', r.ok, JSON.stringify(r).slice(0, 120));
  const ex: any = await volt(p, 'collection:export', { id: col.id, collectionId: col.id, format: 'postman' }); console.log('IPC export:', JSON.stringify(ex).slice(0, 200));
  // UI: open request, send
  await p.locator('text=ReqA').first().evaluate((e: HTMLElement) => e.click()); await sleep(1200); await shot(p, 'r2-ro-open-request');
  console.log('editor locked? url input readonly:', await p.evaluate(() => [...document.querySelectorAll('input,textarea,[contenteditable]')].slice(0, 6).map((e: any) => [e.tagName, e.readOnly ?? e.getAttribute('contenteditable')])));
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^\s*Send\b/.test(x.innerText)) as HTMLElement; b?.click(); }); await sleep(2500);
  const t = await text(p); console.log('after Send UI shows response:', /readonly/.test(t), '200' + (/200/.test(t))); await shot(p, 'r2-ro-sent');
  const copyBtn = await p.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.title || b.getAttribute('aria-label') || b.innerText).filter((x) => /copy|export|save/i.test(x)).slice(0, 6)); console.log('copy/export controls:', JSON.stringify(copyBtn));
  srv.close(); process.exit(0); })();
