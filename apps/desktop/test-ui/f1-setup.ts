// F1 UI verification: seed users/team/workspace on the dev backend (VOLT_API_URL).
//   tsx test-ui/f1-setup.ts <stateFile>
import fs from 'node:fs';
const api = process.env.VOLT_API_URL!;
const pw = 'Passw0rd!test1';
async function call(method: string, p: string, token?: string, body?: unknown) {
  const r = await fetch(`${api}/api${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${t}`);
  return j;
}
async function user(tag: string) {
  const email = `${tag}-${Date.now()}@example.com`;
  const reg = await call('POST', '/auth/register', undefined, { email, name: `User ${tag}`, password: pw });
  const login = await call('POST', '/auth/login', undefined, { email, password: pw });
  return { email, id: login.user.id, token: login.sessionId, reg };
}
(async () => {
  const A = await user('a'), B = await user('b'), C = await user('c');
  const team = await call('POST', '/teams', A.token, { name: 'Acme Team' });
  const ws = await call('POST', '/workspaces', A.token, { name: 'Acme WS', teamId: team.id });
  const inv = await call('POST', `/teams/${team.id}/invite`, A.token, { email: B.email });
  const inv2 = await call('POST', `/teams/${team.id}/invite`, A.token, { email: `other-${Date.now()}@example.com` });
  const state = { api, pw, A, B, C, team, ws, inv, inv2 };
  fs.writeFileSync(process.argv[2], JSON.stringify(state, null, 2));
  console.log(JSON.stringify({ team, ws, inv, inv2 }, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
