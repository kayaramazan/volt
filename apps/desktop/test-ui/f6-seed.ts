// F6 UI test seed: folder "Payments" (+ "Locked sub") with requests incl. an XSS description and a literal secret header.
import './f4-env';
import fs from 'node:fs';
import { connect, volt, sleep, SCRATCH } from './f4-lib';
(async () => { const { page: a, browser } = await connect('A');
  const wl: any = (await volt(a, 'workspace:list')).v; const ws = wl.team[0];
  for (const c of ((await volt(a, 'collection:list', { workspaceId: ws.id })).v as any[])) await volt(a, 'collection:delete', { id: c.id });
  const col: any = (await volt(a, 'collection:create', { workspaceId: ws.id, name: 'Payments', parentId: null })).v;
  const sub: any = (await volt(a, 'collection:create', { workspaceId: ws.id, name: 'Refunds', parentId: col.id })).v;
  await volt(a, 'collection:update', { id: col.id, description: 'Docs <script>alert(1)</script> [x](javascript:alert(2)) <img src=x onerror=alert(3)> **bold**' });
  const r1: any = (await volt(a, 'apiRequest:create', { workspaceId: ws.id, collectionId: col.id, name: 'Get invoice', method: 'GET', url: 'https://api.example.com/invoices/1', description: 'Fetch <b onclick=alert(1)>one</b> invoice [bad](javascript:alert(1))', headers: [{ id: 'h1', key: 'Authorization', value: 'Bearer ' + ['sk', 'live', 'SUPERSECRET123456789'].join('_'), enabled: true }, { id: 'h2', key: 'Accept', value: 'application/json', enabled: true }] })).v;
  const r2: any = (await volt(a, 'apiRequest:create', { workspaceId: ws.id, collectionId: sub.id, name: 'Refund one', method: 'POST', url: 'https://api.example.com/refunds' })).v;
  fs.writeFileSync(`${SCRATCH}/seed.json`, JSON.stringify({ ws: ws.id, col: col.id, sub: sub.id, r1: r1.id, r2: r2.id }));
  await volt(a, 'sync:force', { workspaceId: ws.id }); await sleep(3000);
  console.log(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8')); await browser.close(); process.exit(0); })();
