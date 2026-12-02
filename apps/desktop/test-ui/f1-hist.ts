import { connect, volt, state } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect(process.argv[2] as any);
  const l: any = await volt(page, 'history:list', { workspaceId: st.ws.id });
  for (const e of l.v.entries) { const g: any = await volt(page, 'history:get', { id: e.id }); const s = JSON.stringify(g.v); console.log(e.url, 'has A:', s.includes('A-SECRET-VALUE'), 'has B:', s.includes('B-SECRET-VALUE'), 'has <secret>:', s.includes('<secret>')); }
  await browser.close(); })();
