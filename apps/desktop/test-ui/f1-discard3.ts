import { connect, volt, sleep, state } from './f1-lib';
(async () => { const st = state(); const { page, browser } = await connect('B');
  const r = await page.evaluate(async (id) => { try { return { ok: true, v: await (window as any).volt.discardLocalChanges(id) }; } catch (e: any) { return { ok: false, err: String(e?.message ?? e) }; } }, st.ws.id);
  console.log(JSON.stringify(r)); await sleep(3000);
  const g: any = await volt(page, 'apiRequest:get', { id: st.seed.reqs[2] }); console.log(g.v.name, g.v.dirty, JSON.stringify((await volt(page, 'sync:status') as any).v));
  await browser.close(); })();
