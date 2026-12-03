import './f8-env';
import { api, st, setSub, sql, account } from './f8-lib';
(async () => { const s = st();
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 });
  for (const n of [] as string[]) { const r = await api('POST', '/workspaces', s.OWN.token, { name: n, teamId: s.teamId }); console.log(n, r.status); await new Promise(r => setTimeout(r, 1100)); }
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true });
  for (const w of ['OWN', 'VWR']) { const r = await account(w); console.log(w, JSON.stringify([...(r.personal ?? []), ...(r.team ?? [])].map((x: any) => [x.name, x.role, x.readOnly]))); }
  // personal IND: Pro lapsed with 5 personal workspaces => over free cap(3)
  setSub({ user: s.IND.id }, { plan: 'PRO', status: 'ACTIVE' }); for (const n of ['P4', 'P5']) { const r = await api('POST', '/workspaces', s.IND.token, { name: n }); console.log(n, r.status); await new Promise(r => setTimeout(r, 1100)); }
  setSub({ user: s.IND.id }, { plan: 'PRO', status: 'UNPAID', graceDays: -2, paid: true });
  const r = await account('IND'); console.log('IND', JSON.stringify(r.account), JSON.stringify([...(r.personal ?? [])].map((x: any) => [x.name, x.role, x.readOnly])));
})();
