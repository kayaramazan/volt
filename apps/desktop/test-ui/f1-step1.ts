import { connect, volt, state, sleep } from './f1-lib';
(async () => {
  const st = state();
  for (const [n, u] of [['A', st.A], ['B', st.B], ['C', st.C]] as const) {
    const { page, browser } = await connect(n);
    const r = await volt(page, 'auth:login', { email: u.email, password: st.pw });
    console.log(n, JSON.stringify(r).slice(0, 200));
    await sleep(2500);
    console.log(n, 'ws', JSON.stringify(await volt(page, 'workspace:list')).slice(0, 400));
    await browser.close();
  }
})();
