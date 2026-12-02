// Seed users A(owner) B(editor) C(viewer) D(no team) and team on a backend. tsx test-ui/f2-setup.ts <plain|smtp>
import fs from 'node:fs';
import { env, api, SCRATCH } from './f2-lib';
const pw = 'Passw0rd!test1';
(async () => {
  const base = env()[process.argv[2] ?? 'plain'];
  const u = async (tag: string) => { const email = `${tag}-${Date.now()}@example.com`; await api('POST', '/auth/register', undefined, { email, name: `User ${tag.toUpperCase()}`, password: pw }, base); const l = await api('POST', '/auth/login', undefined, { email, password: pw }, base); return { email, id: l.body.user.id, token: l.body.sessionId }; };
  const A = await u('a'), B = await u('b'), C = await u('c'), D = await u('d');
  const team = (await api('POST', '/teams', A.token, { name: 'Acme Team' }, base)).body;
  const ws = (await api('POST', '/workspaces', A.token, { name: 'Acme WS', teamId: team.id }, base)).body;
  for (const [X, role] of [[B, 'EDITOR'], [C, 'VIEWER']] as const) {
    const inv = (await api('POST', `/teams/${team.id}/invite`, A.token, { email: X.email, role }, base)).body;
    const r = await api('POST', `/teams/invite/${inv.code}/accept`, X.token, undefined, base); console.log(role, r.status, JSON.stringify(r.body).slice(0, 100));
  }
  fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify({ api: base, pw, A, B, C, D, team, ws }, null, 1));
  console.log('ok', team.id);
})();
