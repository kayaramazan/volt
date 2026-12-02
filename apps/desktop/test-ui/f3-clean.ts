import { connect, st, volt } from './f3-lib';
(async () => { const s = st(); const a = await connect('A'); const p = a.page; const l = (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v;
  for (const b of l) if (/^(Fill|Board|Big|Runner)/.test(b.name)) await volt(p, 'chain:delete', { id: b.id });
  console.log('left', (await volt(p, 'chain:list', { workspaceId: s.ws.id })).v.map((x: any) => x.name)); await a.browser.close(); })();
