import { connect, volt, state, sleep } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect('B');
  const r: any = await volt(page, 'env:update', { id: st.seed.env, variables: [{ key: 'host', value: 'http://127.0.0.1:9455', enabled: true }, { key: 'apiToken', value: '', secret: true, enabled: true }] });
  console.log(r.ok, r.err ?? ''); const l: any = await volt(page, 'env:list', { workspaceId: st.ws.id }); console.log(JSON.stringify(l.v[0].variables), 'sync', JSON.stringify((await volt(page, 'sync:status') as any).v).slice(0, 200));
  await browser.close(); })();
