// F8a functional QA: concurrency and edge cases of the company rules.
// (2) one-company rule and seat limit under concurrency, pending invites hold
// a seat, transfer / leave / delete / last owner. DB-backed: pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, OrgRole, TeamRole, SubscriptionStatus } from '@volt/db';
import { CompanyService } from '../src/company/company.service';
import { TeamService } from '../src/team/team.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const codeOf = (e: unknown) => (e instanceof AppError ? e.code : String((e as Error)?.message ?? e));

describe.skipIf(!dbTestsEnabled())('F8 QA: company rules under concurrency and at the edges', () => {
  const ent = new EntitlementService();
  const svc = new CompanyService(undefined, new AuditService(), ent);
  const teams = new TeamService(undefined, ent, svc);
  type U = { id: string; email: string; name: string };
  let n = 0;
  const mk = async (name = `q${++n}`): Promise<U> => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const join = async (owner: U, orgId: string, u: U, orgRole: 'MEMBER' | 'ADMIN' = 'MEMBER', teamId?: string) => {
    const inv = await svc.invite(owner.id, orgId, { email: u.email, orgRole, teamId });
    return svc.acceptInvite(u.id, inv.code, u.email);
  };
  const settle = <T>(ps: Promise<T>[]) => Promise.allSettled(ps);
  const ok = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length;
  const reasons = (r: PromiseSettledResult<unknown>[]) =>
    r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => codeOf(x.reason));

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  // ───────────── one company per user, concurrently ─────────────
  it('two accepts at once from two companies: exactly one membership, loser keeps its invite and leaks no team seat (8 rounds)', async () => {
    for (let round = 0; round < 8; round++) {
      const a = await mk();
      const b = await mk();
      const u = await mk();
      const orgA = await svc.create(a.id, `A${round}`);
      const orgB = await svc.create(b.id, `B${round}`);
      const tA = await svc.createTeam(a.id, orgA.id, 'TA');
      const tB = await svc.createTeam(b.id, orgB.id, 'TB');
      const iA = await svc.invite(a.id, orgA.id, { email: u.email, teamId: tA.id });
      const iB = await svc.invite(b.id, orgB.id, { email: u.email, teamId: tB.id });
      const res = await settle([svc.acceptInvite(u.id, iA.code, u.email), svc.acceptInvite(u.id, iB.code, u.email)]);
      expect(ok(res), `round ${round}: ${reasons(res)}`).toBe(1);
      expect(reasons(res)).toEqual(['ALREADY_IN_COMPANY']);
      expect(await prisma.organizationMember.count({ where: { userId: u.id } })).toBe(1);
      expect(await prisma.teamMember.count({ where: { userId: u.id } })).toBe(1);
      const winner = (await prisma.organizationMember.findUniqueOrThrow({ where: { userId: u.id } })).organizationId;
      const loserInvite = winner === orgA.id ? iB : iA;
      expect((await prisma.teamInvite.findUniqueOrThrow({ where: { id: loserInvite.id } })).acceptedAt).toBeNull();
    }
  });

  it('team-invite accept (desktop path) racing a company-invite accept: still one company', async () => {
    const a = await mk();
    const b = await mk();
    const u = await mk();
    const orgA = await svc.create(a.id, 'A');
    const orgB = await svc.create(b.id, 'B');
    const tA = await svc.createTeam(a.id, orgA.id, 'TA');
    const iA = await teams.invite(a.id, tA.id, u.email, 'EDITOR');
    const iB = await svc.invite(b.id, orgB.id, { email: u.email });
    const res = await settle([teams.acceptInvite(u.id, iA.code, u.email), svc.acceptInvite(u.id, iB.code, u.email)]);
    expect(ok(res), reasons(res).join()).toBe(1);
    expect(await prisma.organizationMember.count({ where: { userId: u.id } })).toBe(1);
  });

  it('the same invite accepted twice at once: one success, one team seat, one MEMBER_JOINED row', async () => {
    const o = await mk();
    const u = await mk();
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    const inv = await svc.invite(o.id, org.id, { email: u.email, teamId: t.id });
    const res = await settle(Array.from({ length: 5 }, () => svc.acceptInvite(u.id, inv.code, u.email)));
    expect(ok(res), reasons(res).join()).toBe(1);
    expect(new Set(reasons(res))).toEqual(new Set(['INVITE_ALREADY_ACCEPTED']));
    expect(await prisma.teamMember.count({ where: { teamId: t.id, userId: u.id } })).toBe(1);
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'MEMBER_JOINED' } })).toBe(1);
  });

  it('three parallel company creates by one user: one company, one trial, others 409', async () => {
    const u = await mk();
    const res = await settle([svc.create(u.id, 'A'), svc.create(u.id, 'B'), svc.create(u.id, 'C')]);
    expect(ok(res)).toBe(1);
    expect(new Set(reasons(res))).toEqual(new Set(['ALREADY_IN_COMPANY']));
    expect(await prisma.organization.count()).toBe(1);
    expect(await prisma.subscription.count()).toBe(1);
  });

  it('old-desktop POST /teams from two devices at once for a user in no company: one company', async () => {
    const u = await mk();
    const res = await settle([svc.createTeamForCaller(u.id, 'T1'), svc.createTeamForCaller(u.id, 'T2')]);
    expect(res.every((r) => r.status === 'fulfilled'), reasons(res).join()).toBe(true);
    expect(await prisma.organization.count()).toBe(1);
    expect(await prisma.team.count()).toBe(2);
  });

  // ───────────── seats under concurrency ─────────────
  it('two invites for the last seat: exactly one succeeds, used never exceeds the cap (trial: 10)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    for (let i = 0; i < 8; i++) await svc.invite(o.id, org.id, { email: `p${i}@volt.test` }); // 9 used
    const res = await settle([svc.invite(o.id, org.id, { email: 'x1@volt.test' }), svc.invite(o.id, org.id, { email: 'x2@volt.test' })]);
    expect(ok(res)).toBe(1);
    expect(reasons(res)).toEqual(['PLAN_LIMIT_EXCEEDED']);
    expect((await svc.seatUsage(org.id)).used).toBe(10);
  });

  it('12 parallel invites with 5 seats left: exactly 5 succeed', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    for (let i = 0; i < 4; i++) await svc.invite(o.id, org.id, { email: `p${i}@volt.test` }); // 5 used
    const res = await settle(Array.from({ length: 12 }, (_, i) => svc.invite(o.id, org.id, { email: `r${i}@volt.test` })));
    expect(ok(res)).toBe(5);
    expect((await svc.seatUsage(org.id)).used).toBe(10);
  });

  it('company-invite and desktop team-invite race for the last seat: exactly one wins', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    for (let i = 0; i < 8; i++) await svc.invite(o.id, org.id, { email: `p${i}@volt.test` });
    const res = await settle([svc.invite(o.id, org.id, { email: 'c@volt.test' }), teams.invite(o.id, t.id, 'd@volt.test', 'EDITOR')]);
    expect(ok(res), reasons(res).join()).toBe(1);
    expect((await svc.seatUsage(org.id)).used).toBe(10);
  });

  it('same email invited twice at once (different case): one invite', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const res = await settle([svc.invite(o.id, org.id, { email: 'Same@Volt.test' }), svc.invite(o.id, org.id, { email: 'same@volt.test' })]);
    expect(ok(res)).toBe(1);
    expect(reasons(res)).toEqual(['INVITE_EXISTS']);
  });

  it('parallel team creates at cap-1 (Business: 10): exactly one succeeds', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    for (let i = 0; i < 9; i++) await svc.createTeam(o.id, org.id, `T${i}`);
    const res = await settle(Array.from({ length: 5 }, (_, i) => svc.createTeam(o.id, org.id, `R${i}`)));
    expect(ok(res)).toBe(1);
    expect(new Set(reasons(res))).toEqual(new Set(['PLAN_LIMIT_EXCEEDED']));
    expect(await prisma.team.count({ where: { organizationId: org.id } })).toBe(10);
  });

  it('pending invites hold a seat; revoke and expiry free it; accepting a held invite does not grow usage; resending an expired invite needs a free seat', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const invs = [];
    for (let i = 0; i < 9; i++) invs.push(await svc.invite(o.id, org.id, { email: `p${i}@volt.test` }));
    expect((await svc.seatUsage(org.id)).used).toBe(10);
    expect(codeOf(await svc.invite(o.id, org.id, { email: 'over@volt.test' }).catch((e) => e))).toBe('PLAN_LIMIT_EXCEEDED');
    // revoke frees
    await svc.revokeInvite(o.id, org.id, invs[0]!.id);
    expect((await svc.seatUsage(org.id)).used).toBe(9);
    // expiry frees without any timer
    await prisma.teamInvite.update({ where: { id: invs[1]!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await svc.seatUsage(org.id)).used).toBe(8);
    await svc.invite(o.id, org.id, { email: 'a@volt.test' });
    await svc.invite(o.id, org.id, { email: 'b@volt.test' }); // full again
    expect((await svc.seatUsage(org.id)).used).toBe(10);
    // reviving the expired invite while full is refused
    expect(codeOf(await svc.resendInvite(o.id, org.id, invs[1]!.id).catch((e) => e))).toBe('PLAN_LIMIT_EXCEEDED');
    // an expired invite cannot be accepted
    const late = await mk('p1');
    expect(codeOf(await svc.acceptInvite(late.id, invs[1]!.code, late.email).catch((e) => e))).toBe('INVITE_EXPIRED');
    // accepting a held one at full: allowed and usage stays 10
    const p2 = await mk('p2');
    await svc.acceptInvite(p2.id, invs[2]!.code, p2.email);
    expect((await svc.seatUsage(org.id)).used).toBe(10);
  });

  // (Fixed by a developer while QA ran; kept as a regression test.)
  it('a guest invited by e-mail is not counted twice (one person, one seat)', async () => {
    const o = await mk();
    const g = await mk('guest');
    const gOwner = await mk();
    const orgG = await svc.create(gOwner.id, 'G');
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    // g becomes a guest of A's team through the old data shape (migration state).
    await prisma.teamMember.create({ data: { teamId: t.id, userId: g.id, role: TeamRole.EDITOR } });
    await join(gOwner, orgG.id, g); // member of another company
    expect((await svc.seatUsage(org.id)).guests).toBe(1);
    const before = (await svc.seatUsage(org.id)).used; // owner + guest
    expect(before).toBe(2);
    await svc.invite(o.id, org.id, { email: g.email });
    // One person must not take two seats.
    expect((await svc.seatUsage(org.id)).used).toBe(before);
  });

  // ───────────── transfer / leave / last owner ─────────────
  it('owner: cannot leave, cannot remove self, cannot be removed by an admin, cannot be demoted', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    expect(codeOf(await svc.leave(o.id, org.id).catch((e) => e))).toBe('CANNOT_REMOVE_COMPANY_OWNER');
    expect(codeOf(await svc.removeMember(o.id, org.id, o.id).catch((e) => e))).toBe('CANNOT_REMOVE_COMPANY_OWNER');
    expect(codeOf(await svc.removeMember(a.id, org.id, o.id).catch((e) => e))).toBe('CANNOT_REMOVE_COMPANY_OWNER');
    expect(codeOf(await svc.setRole(a.id, org.id, o.id, 'MEMBER').catch((e) => e))).toBe('CANNOT_REMOVE_COMPANY_OWNER');
    expect(await prisma.organizationMember.findUniqueOrThrow({ where: { userId: o.id } })).toMatchObject({ role: 'OWNER' });
  });

  it('transfer: only to an ADMIN member of this company; not to self, a MEMBER, an outsider or a user of another company', async () => {
    const o = await mk();
    const a = await mk();
    const m = await mk();
    const other = await mk();
    const out = await mk();
    const org = await svc.create(o.id, 'A');
    await svc.create(other.id, 'B');
    await join(o, org.id, a, 'ADMIN');
    await join(o, org.id, m, 'MEMBER');
    expect(codeOf(await svc.transferOwnership(o.id, org.id, o.id).catch((e) => e))).toBe('CANNOT_REMOVE_COMPANY_OWNER');
    expect(codeOf(await svc.transferOwnership(o.id, org.id, m.id).catch((e) => e))).toBe('COMPANY_ROLE');
    expect(codeOf(await svc.transferOwnership(o.id, org.id, out.id).catch((e) => e))).toBe('NOT_COMPANY_MEMBER');
    expect(codeOf(await svc.transferOwnership(o.id, org.id, other.id).catch((e) => e))).toBe('NOT_COMPANY_MEMBER');
    expect(codeOf(await svc.transferOwnership(a.id, org.id, a.id).catch((e) => e))).toBe('COMPANY_ROLE');
    await svc.transferOwnership(o.id, org.id, a.id);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).ownerId).toBe(a.id);
    const roles = Object.fromEntries((await prisma.organizationMember.findMany({ where: { organizationId: org.id } })).map((x) => [x.userId, x.role]));
    expect(roles).toEqual({ [a.id]: OrgRole.OWNER, [o.id]: OrgRole.ADMIN, [m.id]: OrgRole.MEMBER });
    // Old owner can now leave; the old-owner-only actions are refused.
    expect(codeOf(await svc.rename(o.id, org.id, 'nope').catch((e) => e))).toBe('COMPANY_ROLE');
    await svc.leave(o.id, org.id);
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id, role: 'OWNER' } })).toBe(1);
  });

  // DEFECT F8QA-01: fixed (membership lock, checks re-run inside).
  it('invariant under a race: transfer to X while X leaves (and while X is removed): the company always has exactly one OWNER member equal to organizations.owner_id (15 rounds)', async () => {
    const bad: string[] = [];
    for (let round = 0; round < 15; round++) {
      const o = await mk();
      const x = await mk();
      const org = await svc.create(o.id, `R${round}`);
      await join(o, org.id, x, 'ADMIN');
      const second = round % 2 ? svc.leave(x.id, org.id) : svc.removeMember(o.id, org.id, x.id);
      await settle([svc.transferOwnership(o.id, org.id, x.id), second]);
      const rows = await prisma.organizationMember.findMany({ where: { organizationId: org.id } });
      const owners = rows.filter((r) => r.role === 'OWNER');
      const orgRow = await prisma.organization.findUniqueOrThrow({ where: { id: org.id } });
      if (owners.length !== 1 || owners[0]!.userId !== orgRow.ownerId) {
        bad.push(`round ${round}: owners=${owners.map((x2) => x2.userId === x.id ? 'x' : 'o')} ownerId=${orgRow.ownerId === x.id ? 'x' : 'o'} members=${rows.length}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('remove member: team seats and sent invites go, their personal workspace stays, the person can join another company; a team they owned goes to the company owner', async () => {
    const o = await mk();
    const a = await mk();
    const m = await mk();
    const other = await mk();
    const org = await svc.create(o.id, 'A');
    const orgB = await svc.create(other.id, 'B');
    await join(o, org.id, a, 'ADMIN');
    const t = await svc.createTeam(a.id, org.id, 'AdminsTeam'); // owned by the admin
    await join(o, org.id, m, 'MEMBER', t.id);
    const sent = await svc.invite(a.id, org.id, { email: 'sent@volt.test' });
    await prisma.workspace.create({ data: { name: 'personal', ownerUserId: a.id } });
    await prisma.workspace.create({ data: { name: 'teamws', ownerTeamId: t.id } });
    await svc.removeMember(o.id, org.id, a.id);
    expect(await prisma.organizationMember.findUnique({ where: { userId: a.id } })).toBeNull();
    expect(await prisma.teamMember.count({ where: { userId: a.id } })).toBe(0);
    expect(await prisma.teamInvite.findUnique({ where: { id: sent.id } })).toBeNull();
    const team = await prisma.team.findUniqueOrThrow({ where: { id: t.id }, include: { members: true } });
    expect(team.ownerId).toBe(o.id);
    expect(team.members.find((x) => x.userId === o.id)?.role).toBe('OWNER');
    expect(await prisma.workspace.count({ where: { ownerUserId: a.id, deletedAt: null } })).toBe(1);
    expect(await prisma.workspace.count({ where: { ownerTeamId: t.id, deletedAt: null } })).toBe(1);
    // freed: can join another company now
    const inv = await svc.invite(other.id, orgB.id, { email: a.email });
    await svc.acceptInvite(a.id, inv.code, a.email);
    expect((await prisma.organizationMember.findUniqueOrThrow({ where: { userId: a.id } })).organizationId).toBe(orgB.id);
  });

  it('removing the last OWNER of a team is refused, also for company admins; promoting a second owner lets it through', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    const t = await svc.createTeam(o.id, org.id, 'T');
    expect(codeOf(await svc.removeTeamMember(a.id, org.id, t.id, o.id).catch((e) => e))).toBe('CANNOT_REMOVE_LAST_OWNER');
    await svc.addTeamMember(a.id, org.id, t.id, a.id, TeamRole.OWNER);
    await svc.removeTeamMember(a.id, org.id, t.id, o.id);
    expect(await prisma.teamMember.count({ where: { teamId: t.id, role: 'OWNER' } })).toBe(1);
    // Desktop path: demoting / removing the only owner.
    expect(codeOf(await teams.removeMember(a.id, t.id, a.id).catch((e) => e))).toMatch(/LAST_OWNER|ROLE|OWNER/);
    expect(await prisma.teamMember.count({ where: { teamId: t.id, role: 'OWNER' } })).toBe(1);
  });

  it('company delete: refused with a live subscription and for non-owners; otherwise teams, invites and member rows go, workspaces are soft-deleted (not purged), personal workspaces and the billing row stay, people are free to join another company', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    const t = await svc.createTeam(o.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'tw', ownerTeamId: t.id } });
    const pw = await prisma.workspace.create({ data: { name: 'pw', ownerUserId: a.id } });
    await svc.invite(o.id, org.id, { email: 'pend@volt.test' });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { billingSubscriptionId: 'sub_live', status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c' } });
    expect(codeOf(await svc.remove(o.id, org.id).catch((e) => e))).toBe('SUBSCRIPTION_ACTIVE');
    expect(codeOf(await svc.remove(a.id, org.id).catch((e) => e))).toBe('COMPANY_ROLE');
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: SubscriptionStatus.CANCELED } });
    await svc.remove(o.id, org.id);
    const w = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    expect(w.deletedAt).not.toBeNull();
    expect(w.ownerUserId).toBe(o.id);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: pw.id } })).deletedAt).toBeNull();
    expect(await prisma.team.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await prisma.teamInvite.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await prisma.subscription.count({ where: { organizationId: org.id } })).toBe(1);
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'COMPANY_DELETED' } })).toBe(1);
    // gone for everyone
    expect(codeOf(await svc.overview(o.id, org.id).catch((e) => e))).toBe('NOT_COMPANY_MEMBER');
    expect(codeOf(await svc.members(a.id, org.id).catch((e) => e))).toBe('NOT_COMPANY_MEMBER');
    expect((await svc.account(a)).company).toBeNull();
    // free to start over
    const again = await svc.create(a.id, 'A again');
    expect(again.id).not.toBe(org.id);
    // deleting twice
    expect(codeOf(await svc.remove(o.id, org.id).catch((e) => e))).toBe('NOT_COMPANY_MEMBER');
  });

  it('an invite to a deleted company is dead, and a deleted company cannot be joined through an old team invite', async () => {
    const o = await mk();
    const u = await mk();
    const org = await svc.create(o.id, 'A');
    const t = await svc.createTeam(o.id, org.id, 'T');
    const inv = await svc.invite(o.id, org.id, { email: u.email, teamId: t.id });
    await svc.remove(o.id, org.id);
    expect(codeOf(await svc.acceptInvite(u.id, inv.code, u.email).catch((e) => e))).toBe('INVITE_NOT_FOUND');
    expect(await prisma.organizationMember.findUnique({ where: { userId: u.id } })).toBeNull();
  });

  it('company member roles: an ADMIN can promote and demote other non-owners; ADMIN joining a team is audited', async () => {
    const o = await mk();
    const a = await mk();
    const m = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    await join(o, org.id, m, 'MEMBER');
    await svc.setRole(a.id, org.id, m.id, 'ADMIN');
    expect((await prisma.organizationMember.findUniqueOrThrow({ where: { userId: m.id } })).role).toBe('ADMIN');
    await svc.setRole(a.id, org.id, m.id, 'MEMBER');
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'COMPANY_ROLE_CHANGED' } })).toBe(2);
    const t = await svc.createTeam(o.id, org.id, 'T');
    await svc.addTeamMember(a.id, org.id, t.id, a.id, TeamRole.VIEWER);
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'ADMIN_JOINED_TEAM' } })).toBe(1);
  });

  // Lead ruling (defect round 1): team delete is for the company OWNER and the team's own owner.
  it('team delete: a company ADMIN who is not a team owner gets 403; the team owner and the company owner may delete', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'A');
    await join(o, org.id, a, 'ADMIN');
    const t = await svc.createTeam(o.id, org.id, 'T');
    const ws = await prisma.workspace.create({ data: { name: 'tw', ownerTeamId: t.id } });
    expect(codeOf(await svc.deleteTeam(a.id, org.id, t.id).catch((e) => e))).toBe('COMPANY_ROLE');
    await svc.addTeamMember(a.id, org.id, t.id, a.id, TeamRole.EDITOR);
    expect(codeOf(await svc.deleteTeam(a.id, org.id, t.id).catch((e) => e))).toBe('COMPANY_ROLE');
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).deletedAt).toBeNull();
    // The admin's own team: allowed.
    const own = await svc.createTeam(a.id, org.id, 'Mine');
    await svc.deleteTeam(a.id, org.id, own.id);
    // Company owner: allowed for any company team.
    await svc.deleteTeam(o.id, org.id, t.id);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).deletedAt).not.toBeNull();
  });

  it('GUEST_NOT_ALLOWED and no guest creation through any admin path', async () => {
    const o = await mk();
    const other = await mk();
    const u = await mk();
    const org = await svc.create(o.id, 'A');
    const orgB = await svc.create(other.id, 'B');
    await join(other, orgB.id, u);
    const t = await svc.createTeam(o.id, org.id, 'T');
    expect(codeOf(await svc.addTeamMember(o.id, org.id, t.id, u.id, TeamRole.EDITOR).catch((e) => e))).toBe('GUEST_NOT_ALLOWED');
    const loner = await mk();
    expect(codeOf(await svc.addTeamMember(o.id, org.id, t.id, loner.id, TeamRole.EDITOR).catch((e) => e))).toBe('GUEST_NOT_ALLOWED');
    // Desktop path: team-level role change / invite accept for a member of another company.
    const inv = await teams.invite(o.id, t.id, u.email, 'EDITOR');
    expect(codeOf(await teams.acceptInvite(u.id, inv.code, u.email).catch((e) => e))).toBe('ALREADY_IN_COMPANY');
    expect(await prisma.teamMember.count({ where: { teamId: t.id, userId: u.id } })).toBe(0);
  });

  // ───────────── members list ─────────────
  it('members pagination: 120 members across 3 pages, no duplicates, no skips, stable with equal joined_at', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'A');
    const same = new Date(Date.now() - DAY);
    const users = await Promise.all(Array.from({ length: 119 }, (_, i) => mk(`bulk${i}`)));
    await prisma.organizationMember.createMany({ data: users.map((u) => ({ organizationId: org.id, userId: u.id, role: OrgRole.MEMBER, joinedAt: same })) });
    const seen: string[] = [];
    let cursor: string | null | undefined;
    let pages = 0;
    do {
      const page = await svc.members(o.id, org.id, cursor);
      seen.push(...page.members.map((m) => m.userId));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    // A forged cursor never throws a 500.
    expect(await svc.members(o.id, org.id, 'not-base64!!').then(() => 'ok', codeOf)).toBe('ok');
  });
});
