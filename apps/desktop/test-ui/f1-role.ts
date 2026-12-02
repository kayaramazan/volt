import { state, api } from './f1-lib';
(async () => { const st = state(); const role = process.argv[2] ?? 'VIEWER';
  const r = await api('PATCH', `/teams/${st.team.id}/members/${st.B.id}`, st.A.token, { role }); console.log(r.status, JSON.stringify(r.body).slice(0,200)); })();
