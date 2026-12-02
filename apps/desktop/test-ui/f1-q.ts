import { connect, volt, state } from './f1-lib';
(async () => { const st = state(); const who = process.argv[2] as any; const ch = process.argv[3]; const extra = process.argv[4] ? JSON.parse(process.argv[4]) : {};
  const { page, browser } = await connect(who); console.log(JSON.stringify(await volt(page, ch, { workspaceId: st.ws.id, ...extra }), null, 1).slice(0, 3000)); await browser.close(); })();
