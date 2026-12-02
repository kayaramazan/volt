import { connect, volt, state } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect(process.argv[2] as any);
  const l: any = await volt(page, 'history:list', { workspaceId: st.ws.id });
  const g: any = await volt(page, 'history:get', { id: l.v.entries[0].id }); const s = JSON.stringify(g.v);
  for (const m of s.matchAll(/B-SECRET-VALUE|A-SECRET-VALUE/g)) console.log(s.slice(Math.max(0, m.index! - 90), m.index! + 25)); await browser.close(); })();
