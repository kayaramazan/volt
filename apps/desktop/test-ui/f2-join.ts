import { api, st } from './f2-lib';
(async () => { const s = st(); const d = await api('GET', `/teams/${s.team.id}`, s.A.token); console.log(JSON.stringify(d.body).slice(0, 600));
 for (const inv of d.body.invites ?? []) { const X = inv.email === s.B.email ? s.B : s.C; const r = await api('POST', `/teams/invite/${inv.code}/accept`, X.token); console.log(inv.email, r.status); } })();
