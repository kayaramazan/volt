// Seed: IND (individual), OWN/ADM/MEM/VWR (company Acme Co), LEG (legacy team, no company), LATE (second company owner for invite conflict).
import './f8-env';
import fs from 'node:fs';
import { env, api, SCRATCH, sql } from './f8-lib';
const pw = 'Passw0rd!test1';
(async () => {
  const base = env().plain;
  const u = async (tag: string) => { const email = `${tag}-${Date.now()}@example.com`; await api('POST', '/auth/register', undefined, { email, name: `User ${tag.toUpperCase()}`, password: pw }, base); const l = await api('POST', '/auth/login', undefined, { email, password: pw }, base); return { email, id: l.body.user.id, token: l.body.sessionId }; };
  const IND = await u('ind'), OWN = await u('own'), ADM = await u('adm'), MEM = await u('mem'), VWR = await u('vwr'), LEG = await u('leg'), LATE = await u('late');
  const team = (await api('POST', '/teams', OWN.token, { name: 'Acme Co' }, base)); console.log('team', team.status, JSON.stringify(team.body).slice(0, 200));
  const org = sql(`SELECT id FROM organizations WHERE owner_id='${OWN.id}'`);
  const teamId = team.body.id;
  for (const [X, orole, trole] of [[ADM, 'ADMIN', 'EDITOR'], [MEM, 'MEMBER', 'EDITOR'], [VWR, 'MEMBER', 'VIEWER']] as const) {
    sql(`INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (gen_random_uuid(), '${org}', '${X.id}', '${orole}')`);
    sql(`INSERT INTO team_members (id, team_id, user_id, role) VALUES (gen_random_uuid(), '${teamId}', '${X.id}', '${trole}')`);
  }
  const ws = (await api('POST', '/workspaces', OWN.token, { name: 'Acme WS', teamId }, base)); console.log('ws', ws.status, JSON.stringify(ws.body).slice(0, 150));
  // second company for LATE (so "already in a company" conflict) -- created via API
  const t2 = await api('POST', '/teams', LATE.token, { name: 'Other Corp' }, base); console.log('t2', t2.status);
  // legacy team: create, then detach from the company
  const lt = await api('POST', '/teams', LEG.token, { name: 'Legacy Team' }, base); console.log('lt', lt.status);
  const lorg = sql(`SELECT id FROM organizations WHERE owner_id='${LEG.id}'`);
  sql(`UPDATE teams SET organization_id=NULL WHERE id='${lt.body.id}'`); sql(`DELETE FROM subscriptions WHERE organization_id='${lorg}'`); sql(`DELETE FROM organizations WHERE id='${lorg}'`);
  sql(`INSERT INTO subscriptions (id, team_id, plan, status, updated_at) VALUES (gen_random_uuid(), '${lt.body.id}', 'FREE', 'ACTIVE', now())`);
  const lws = await api('POST', '/workspaces', LEG.token, { name: 'Legacy WS', teamId: lt.body.id }, base); console.log('lws', lws.status);
  fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify({ api: base, pw, IND, OWN, ADM, MEM, VWR, LEG, LATE, org, teamId, ws: ws.body, legTeam: lt.body.id }, null, 1));
  for (const w of ['IND', 'OWN', 'ADM', 'MEM', 'VWR', 'LEG']) { const r = await api('GET', '/workspaces', (({ IND, OWN, ADM, MEM, VWR, LEG } as any)[w]).token, undefined, base); console.log(w, r.status, JSON.stringify(r.body.account), JSON.stringify([...(r.body.personal ?? []), ...(r.body.team ?? [])].map((x: any) => [x.name, x.role, x.readOnly]))); }
})();
