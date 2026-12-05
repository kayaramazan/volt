import './f8-env';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { startApp, stopApp, sleep, volt, setSub, st, ud, SCRATCH, shot, text, click, setTheme, loginAs } from './f8-lib';
const who = process.argv[2] ?? 'OWN';
let mcpToken = '';
const rpc = async (url: string, method: string, params: any, id = 1) => { const t = performance.now(); try { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${mcpToken}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(10000) }); const body = await r.text(); return { status: r.status, ms: Math.round(performance.now() - t), body: body.slice(0, 400) }; } catch (e: any) { return { err: String(e?.message ?? e), ms: Math.round(performance.now() - t) }; } };
(async () => { const s = st(); const d = JSON.parse(fs.readFileSync(`${SCRATCH}/r2-OWN.json`, 'utf8'));
  stopApp();
  if (who === 'OWN') {
    const db = `${ud(d.name)}/volt.db`;
    execFileSync('sqlite3', [db, `INSERT INTO conflict_log (id, workspace_id, "table", row_id, previous_state, overwritten_by_name, overwritten_by_user_id, overwritten_at) VALUES ('cf1','${d.ws}','request','${d.rq}','{"name":"Restored name"}','Someone','u1',${Date.now()});`]);
  }
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true });
  let app, p: any;
  if (who === 'OWN') { app = await startApp({ name: d.name }); p = app.page; }
  else { app = await startApp({ fresh: true, name: 'F8-r2-' + who }); p = app.page; await loginAs(p, who); }
  await sleep(6000);
  const wl: any = (await volt(p, 'workspace:list')).v; const ws = wl.team[0]; console.log(who, 'ws planReadOnly', ws.planReadOnly, 'role', ws.role);
  const show = (l: string, r: any) => console.log(l.padEnd(22), (r.ok === false ? 'ERR ' + r.err.replace(/^Error invoking remote method '[^']*': /, '') : 'OK ' + JSON.stringify(r.v).slice(0, 80)));
  show('apiRequest:create', await volt(p, 'apiRequest:create', { workspaceId: ws.id, collectionId: d.col, name: 'x', method: 'GET', url: 'http://x' }));
  show('apiRequest:update', await volt(p, 'apiRequest:update', { id: d.rq, name: 'renamed' }));
  show('apiRequest:delete', await volt(p, 'apiRequest:delete', { id: d.rq }));
  show('collection:create', await volt(p, 'collection:create', { workspaceId: ws.id, name: 'ColB', parentId: null }));
  show('collection:update', await volt(p, 'collection:update', { id: d.col, name: 'ColA2' }));
  show('collection:delete', await volt(p, 'collection:delete', { id: d.col }));
  show('env:create', await volt(p, 'env:create', { workspaceId: ws.id, name: 'EnvB', variables: [] }));
  if (d.env) show('env:update', await volt(p, 'env:update', { id: d.env, name: 'EnvA2' }));
  show('chain:create', await volt(p, 'chain:create', { workspaceId: ws.id, name: 'ChainB' }));
  show('workspace:rename', await volt(p, 'workspace:rename', { id: ws.id, name: 'Renamed' }));
  show('import:source', await volt(p, 'import:source', { workspaceId: ws.id, source: 'curl', content: 'curl http://127.0.0.1:9777/imp' }));
  if (who === 'OWN') show('conflict:restore', await volt(p, 'conflict:restore', { id: 'cf1' }));
  // MCP
  const info: any = (await volt(p, 'mcp:info')).v; const port = info?.status?.port ?? info?.status?.url; console.log('mcp status', JSON.stringify(info?.status).slice(0, 150));
  const url = String(info?.status?.url ?? `http://127.0.0.1:${port}/mcp`); mcpToken = String(info?.status?.token ?? '');
  console.log('MCP initialize', JSON.stringify(await rpc(url, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'f8', version: '1' } })).slice(0, 300));
  const call = async (name: string, args: any) => console.log('MCP', name.padEnd(18), JSON.stringify(await rpc(url, 'tools/call', { name, arguments: args }, 2)).slice(0, 420));
  await call('create_request', { workspaceId: ws.id, collectionId: d.col, name: 'mcpx', method: 'GET', url: 'http://x' });
  await call('update_request', { workspaceId: ws.id, requestId: d.rq, name: 'mcp-renamed', id: d.rq });
  await call('delete_request', { workspaceId: ws.id, requestId: d.rq, id: d.rq });
  await call('create_collection', { workspaceId: ws.id, name: 'mcpcol' });
  await call('import_collection', { workspaceId: ws.id, source: 'curl', content: 'curl http://127.0.0.1:9777/imp' });
  await call('create_environment', { workspaceId: ws.id, name: 'mcpenv', variables: [] });
  await call('create_chain', { workspaceId: ws.id, name: 'mcpchain' });
  await call('list_workspaces', {});
  fs.writeFileSync(`${SCRATCH}/r2b-${who}.ok`, '1');
  if (who !== 'OWN') { process.exit(0); }
  // D3 UI
  await setTheme(p, 'light'); await sleep(1500);
  await p.evaluate(() => { const el = [...document.querySelectorAll('span,div,p')].find((e) => /^ColA/.test((e as HTMLElement).innerText) && e.children.length === 0) as HTMLElement; if (!el) return; const g = el.closest('.group')!; const mb = g.querySelector('button[aria-label="More actions"]') as HTMLElement; const r0 = mb.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, clientX: r0.x + 3, clientY: r0.y + 3, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse', view: window } as any; mb.dispatchEvent(new PointerEvent('pointerdown', o)); mb.dispatchEvent(new MouseEvent('mousedown', o)); mb.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 })); });
  await sleep(600); await shot(p, 'r2-menu');
  for (const [label, shotName] of [[/^Mocks…/, 'r2-mocks-ro'], [/^Auth & headers…/, 'r2-auth-ro']] as const) {
    const it = p.getByText(label); if (!(await it.count())) { console.log('menu item missing', String(label)); continue; }
    await it.first().evaluate((e: HTMLElement) => e.click()); await sleep(900);
    console.log(shotName, (await text(p)).replace(/\n+/g, ' / ').slice(-420)); await shot(p, shotName); await p.keyboard.press('Escape'); await sleep(500);
    await p.evaluate(() => { const el = [...document.querySelectorAll('span,div,p')].find((e) => /^ColA/.test((e as HTMLElement).innerText) && e.children.length === 0) as HTMLElement; const g = el.closest('.group')!; const mb = g.querySelector('button[aria-label="More actions"]') as HTMLElement; const r0 = mb.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, clientX: r0.x + 3, clientY: r0.y + 3, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse', view: window } as any; mb.dispatchEvent(new PointerEvent('pointerdown', o)); mb.dispatchEvent(new MouseEvent('mousedown', o)); mb.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 })); }); await sleep(500);
  }
  process.exit(0); })();
