// F1-02 role downgrade with unsynced edits on B. tsx test-ui/f1-demote.ts
import { connect, volt, state, sleep, api, shotDir } from './f1-lib';
(async () => {
  const st = state(); const id = st.seed.reqs[2];
  const { page, browser } = await connect('B');
  console.log('role now', (await volt(page, 'workspace:list') as any).v.team[0].role);
  const e: any = await volt(page, 'apiRequest:update', { id, name: 'Plain ping EDITED-BY-B' });
  console.log('edit ok', e.ok, e.err ?? '');
  const r = await api('PATCH', `/teams/${st.team.id}/members/${st.B.id}`, st.A.token, { role: 'VIEWER' }); console.log('demote', r.status);
  for (let i = 0; i < 2; i++) { await sleep(2500); console.log(i, JSON.stringify((await volt(page, 'sync:status') as any).v)); }
  await browser.close();
})();
