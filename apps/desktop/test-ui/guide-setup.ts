// Guide screenshots: seed Alex Kim (owner), Sam Lee (editor), Jordan Park (viewer), company Acme, team + workspaces. BUSINESS plan.
import './guide-env';
import './f4-env';
import fs from 'node:fs';
import { env, api, SCRATCH } from './f2-lib';
import { setSub, sql } from './f8-lib';
const pw = 'Passw0rd!test1';
(async () => {
  const base = env().plain;
  const u = async (tag: string, name: string) => { const email = `${tag}@example.com`; await api('POST', '/auth/register', undefined, { email, name, password: pw }, base); const l = await api('POST', '/auth/login', undefined, { email, password: pw }, base); return { email, id: l.body.user.id, token: l.body.sessionId }; };
  const A = await u('alex.kim', 'Alex Kim'), B = await u('sam.lee', 'Sam Lee'), C = await u('jordan.park', 'Jordan Park');
  const team = (await api('POST', '/teams', A.token, { name: 'Acme Backend' }, base)).body;
  sql(`UPDATE users SET email_verified_at = now() WHERE email LIKE '%@example.com'`).toString();
  setSub({ org: team.organizationId }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true });
  try { sql(`UPDATE organizations SET name='Acme' WHERE id='${team.organizationId}'`); } catch (e) { console.log('org rename fail'); }
  const ws = (await api('POST', '/workspaces', A.token, { name: 'Payments API', teamId: team.id }, base)).body;
  const ws2 = (await api('POST', '/workspaces', A.token, { name: 'Platform', teamId: team.id }, base)).body;
  for (const [X, role] of [[B, 'EDITOR'], [C, 'VIEWER']] as const) {
    const inv = (await api('POST', `/teams/${team.id}/invite`, A.token, { email: X.email, role }, base)).body;
    const r = await api('POST', `/teams/invite/${inv.code}/accept`, X.token, undefined, base); console.log(role, r.status);
  }
  const pend = await api('POST', `/teams/${team.id}/invite`, A.token, { email: 'ada.chen@example.com', role: 'EDITOR' }, base); console.log('pending', pend.status);
  fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify({ api: base, pw, A, B, C, team, ws, ws2 }, null, 1));
  console.log('ok', team.id, team.organizationId);
})();
