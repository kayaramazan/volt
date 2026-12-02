// Seed A's team workspace with a collection, requests and an environment (1 secret + 1 plain var).
import { connect, volt, state, sleep } from './f1-lib';
(async () => {
  const st = state(); const ws = st.ws.id;
  const { page, browser } = await connect('A');
  const ok = async (ch: string, i: any) => { const r: any = await volt(page, ch, i); if (!r.ok) throw new Error(ch + ' ' + r.err); return r.v; };
  const col = await ok('collection:create', { workspaceId: ws, parentId: null, name: 'Echo API' });
  const base = { workspaceId: ws, collectionId: col.id, headers: [], queryParams: [], pathVariables: [], auth: { type: 'none' }, preRequestScript: '', postResponseScript: '', description: '', examples: [] };
  const r1 = await ok('apiRequest:create', { ...base, name: 'Get secret echo', method: 'GET', url: '{{host}}/echo', headers: [{ id: 'h1', key: 'X-Token', value: '{{apiToken}}', enabled: true }], queryParams: [{ id: 'q1', key: 'q', value: '1', enabled: true }], sortOrder: 0 });
  const r2 = await ok('apiRequest:create', { ...base, name: 'Post json', method: 'POST', url: '{{host}}/post', body: { type: 'raw', language: 'json', content: '{"hello":"world"}' }, preRequestScript: 'console.log("pre")', sortOrder: 1 });
  const r3 = await ok('apiRequest:create', { ...base, name: 'Plain ping', method: 'GET', url: '{{host}}/ping', sortOrder: 2 });
  const env = await ok('env:create', { workspaceId: ws, name: 'Local' });
  await ok('env:update', { id: env.id, variables: [{ key: 'host', value: 'http://127.0.0.1:9455', enabled: true }, { key: 'apiToken', value: 'A-SECRET-VALUE', secret: true, enabled: true }] });
  await ok('env:setActive', { workspaceId: ws, environmentId: env.id });
  await volt(page, 'sync:force', { workspaceId: ws });
  await sleep(3000);
  console.log(JSON.stringify({ col: col.id, reqs: [r1.id, r2.id, r3.id], env: env.id }));
  console.log(JSON.stringify(await volt(page, 'env:list', { workspaceId: ws })));
  console.log(JSON.stringify(await volt(page, 'sync:status')));
  const fs = await import('node:fs'); const p = require('node:path').join((await import('./f1-lib')).SCRATCH, 'state.json');
  fs.writeFileSync(p, JSON.stringify({ ...st, seed: { col: col.id, reqs: [r1.id, r2.id, r3.id], env: env.id } }, null, 2));
  await browser.close();
})();
