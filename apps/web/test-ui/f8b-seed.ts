// Seeds users/companies. Writes state.json.
import { api, loginTok, sql, setSub, saveSt, PW, env } from './f8b-lib';
(async () => {
  sql('TRUNCATE users, teams, workspaces, organizations CASCADE');
  const S: any = { users: {}, tokens: {} };
  const reg = async (k: string, email: string, name: string) => { const r = await api('POST', '/auth/register', undefined, { email, name, password: PW }); if (r.status >= 300) throw new Error('reg ' + email + JSON.stringify(r)); S.users[k] = { email, id: r.body.user?.id ?? r.body.id }; S.tokens[k] = await loginTok(email); if (!S.users[k].id) S.users[k].id = sql(`select id from users where email='${email}'`); };
  for (const [k, n] of [['owner', 'Olga Owner'], ['admin', 'Adam Admin'], ['member', 'Mia Member'], ['solo', 'Sol Solo'], ['guest', 'Gus Guest'], ['fresh', 'Fran Fresh'], ['bigowner', 'Bo Bigowner'], ['spare', 'Sam Spare']] as const) await reg(k, `${k}@f8b.test`, n);
  sql("update users set email_verified_at = now() where email <> 'fresh@f8b.test'");
  // Northwind Labs
  const org = (await api('POST', '/orgs', S.tokens.owner, { name: 'Northwind Labs' })).body; S.org = org.id;
  const team = (await api('POST', `/orgs/${S.org}/teams`, S.tokens.owner, { name: 'Backend' })).body; S.team = team.id;
  const team2 = (await api('POST', `/orgs/${S.org}/teams`, S.tokens.owner, { name: 'Mobile' })).body; S.team2 = team2.id;
  for (const [k, role, tid] of [['admin', 'ADMIN', null], ['member', 'MEMBER', S.team]] as const) {
    const inv = await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: `${k}@f8b.test`, orgRole: role, ...(tid ? { teamId: tid } : {}) });
    if (inv.status >= 300) throw new Error('inv ' + JSON.stringify(inv));
    const a = await api('POST', `/org-invites/${inv.body.code}/accept`, S.tokens[k]); if (a.status >= 300) throw new Error('acc ' + JSON.stringify(a));
  }
  // guest: team member of Backend with no company membership
  sql(`insert into team_members (id, team_id, user_id, role, joined_at) values (gen_random_uuid(), '${S.team}', '${S.users.guest.id}', 'EDITOR', now())`);
  await api('POST', `/orgs/${S.org}/invites`, S.tokens.owner, { email: 'pending@f8b.test' });
  // Bigco: 60 members
  const big = (await api('POST', '/orgs', S.tokens.bigowner, { name: 'Bigco' })).body; S.big = big.id;
  sql(`insert into users (id, email, password_hash, name, updated_at) select gen_random_uuid(), 'bulk'||g||'@f8b.test', 'x', 'Bulk User '||lpad(g::text,3,'0'), now() from generate_series(1,60) g`);
  sql(`insert into organization_members (id, organization_id, user_id, role, joined_at) select gen_random_uuid(), '${S.big}', u.id, 'MEMBER', now() + (split_part(substr(u.email,5),'@',1)::int || ' seconds')::interval from users u where u.email like 'bulk%@f8b.test'`);
  setSub({ org: S.big }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 100, paid: true, interval: 'MONTH' });
  saveSt(S); console.log('seeded', S.org, S.big); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
