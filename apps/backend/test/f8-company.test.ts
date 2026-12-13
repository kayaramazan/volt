// F8-01 / F8-05 / F8-08 company rules (server side): one company per user,
// roles, seats and teams at the limit and one over, remove / leave /
// transfer / delete, guests, members pagination, company audit log.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, OrgRole, TeamRole, PlanTier, SubscriptionStatus } from '@volt/db';
import { CompanyService } from '../src/company/company.service';
import { TeamService } from '../src/team/team.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) =>
      e instanceof AppError
        ? { code: e.code, status: e.status, extra: e.extra }
        : { code: String((e as Error).message), status: 500 },
  );

describe.skipIf(!dbTestsEnabled())('F8 companies', () => {
  const audit = new AuditService();
  const svc = new CompanyService(undefined, audit, new EntitlementService());
  type U = { id: string; email: string; name: string };
  let n = 0;
  const mk = async (name = `u${++n}`): Promise<U> => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  /** Invite + accept in one go. */
  const join = async (owner: U, orgId: string, u: U, orgRole: 'MEMBER' | 'ADMIN' = 'MEMBER', teamId?: string) => {
    const inv = await svc.invite(owner.id, orgId, { email: u.email, orgRole, teamId });
    return svc.acceptInvite(u.id, inv.code, u.email);
  };

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('create: caller is OWNER, local 7-day Business trial, audited in the same transaction', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    expect(await prisma.organizationMember.findUnique({ where: { userId: o.id } })).toMatchObject({ role: 'OWNER', organizationId: org.id });
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } });
    expect(sub).toMatchObject({ plan: 'BUSINESS', status: 'TRIALING', billingSubscriptionId: null });
    expect(sub.trialEndsAt!.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(sub.trialUsedAt).not.toBeNull();
    const actions = (await prisma.auditLogEntry.findMany({ where: { organizationId: org.id } })).map((a) => a.action);
    expect(actions.sort()).toEqual(['COMPANY_CREATED', 'TRIAL_STARTED']);
  });

  it('one company per user: second create and create by a member are 409 ALREADY_IN_COMPANY', async () => {
    const o = await mk();
    const m = await mk();
    const org = await svc.create(o.id, 'Acme');
    expect(await errOf(svc.create(o.id, 'Second'))).toMatchObject({ code: 'ALREADY_IN_COMPANY', status: 409, extra: { company: 'Acme' } });
    await join(o, org.id, m);
    expect(await errOf(svc.create(m.id, 'Mine'))).toMatchObject({ code: 'ALREADY_IN_COMPANY', status: 409 });
    expect(await prisma.organization.count()).toBe(1);
  });

  it('accept from a user in another company: 409 with their own company, invite stays usable; after leaving, accept works', async () => {
    const a = await mk();
    const b = await mk();
    const u = await mk();
    const orgA = await svc.create(a.id, 'Acme');
    const orgB = await svc.create(b.id, 'Bolt');
    await join(b, orgB.id, u);
    const inv = await svc.invite(a.id, orgA.id, { email: u.email }); // inviter is not told
    expect(inv.code).toBeTruthy();
    expect(await errOf(svc.acceptInvite(u.id, inv.code, u.email))).toMatchObject({
      code: 'ALREADY_IN_COMPANY',
      status: 409,
      extra: { company: 'Bolt' },
    });
    expect((await svc.previewInvite(u.id, inv.code, u.email)).alreadyInCompany).toEqual({ name: 'Bolt' });
    expect((await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } })).acceptedAt).toBeNull();
    await svc.leave(u.id, orgB.id);
    const res = await svc.acceptInvite(u.id, inv.code, u.email);
    expect(res.joinedCompany).toBe(true);
    expect(await prisma.organizationMember.findUnique({ where: { userId: u.id } })).toMatchObject({ organizationId: orgA.id, role: 'MEMBER' });
  });

  it('accept with a team and orgRole ADMIN: company role and team seat', async () => {
    const o = await mk();
    const u = await mk();
    const org = await svc.create(o.id, 'Acme');
    const team = await svc.createTeam(o.id, org.id, 'Core');
    const inv = await svc.invite(o.id, org.id, { email: u.email, orgRole: 'ADMIN', teamId: team.id, teamRole: 'VIEWER' });
    await svc.acceptInvite(u.id, inv.code, u.email);
    expect(await prisma.organizationMember.findUnique({ where: { userId: u.id } })).toMatchObject({ role: 'ADMIN' });
    expect(await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: team.id, userId: u.id } } })).toMatchObject({ role: 'VIEWER' });
  });

  it('seats: trial allows 10 (pending invites hold a seat); the 10th seat is allowed, the 11th refused (402)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    for (let i = 0; i < 9; i++) await svc.invite(o.id, org.id, { email: `p${i}@volt.test` });
    expect((await svc.seatUsage(org.id)).used).toBe(10);
    const e = await errOf(svc.invite(o.id, org.id, { email: 'one-more@volt.test' }));
    expect(e).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402, extra: { details: { limit: 'seats', max: 10, used: 10 } } });
    // Revoking frees the seat.
    const pending = await prisma.teamInvite.findFirstOrThrow({ where: { email: 'p0@volt.test' } });
    await svc.revokeInvite(o.id, org.id, pending.id);
    await svc.invite(o.id, org.id, { email: 'one-more@volt.test' });
  });

  it('seats: paid quantity is the cap; invites dedupe by email (409 INVITE_EXISTS)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    await prisma.subscription.update({
      where: { organizationId: org.id },
      data: { status: SubscriptionStatus.ACTIVE, trialEndsAt: null, billingSubscriptionId: 'sub_x', seats: 2 },
    });
    await svc.invite(o.id, org.id, { email: 'a@volt.test' });
    expect(await errOf(svc.invite(o.id, org.id, { email: 'A@volt.test' }))).toMatchObject({ code: 'INVITE_EXISTS' });
    expect(await errOf(svc.invite(o.id, org.id, { email: 'b@volt.test' }))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
  });

  it('restricted company (paid, lapsed past grace) refuses invites and teams: 403 PLAN_READ_ONLY', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    await prisma.subscription.update({
      where: { organizationId: org.id },
      data: {
        status: SubscriptionStatus.CANCELED,
        trialEndsAt: null,
        billingSubscriptionId: 'sub_x',
        billingCustomerId: 'cus_x',
        graceUntil: new Date(Date.now() - 1000),
        everPaidAt: new Date(Date.now() - 50 * 86_400_000), // a charge went through (second review must-fix 1)
      },
    });
    expect(await errOf(svc.invite(o.id, org.id, { email: 'a@volt.test' }))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
    expect(await errOf(svc.createTeam(o.id, org.id, 'T'))).toMatchObject({ code: 'PLAN_READ_ONLY', status: 403 });
  });

  it('teams: Business allows 10; the 10th is allowed, the 11th refused (402)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    for (let i = 0; i < 10; i++) await svc.createTeam(o.id, org.id, `T${i}`);
    expect(await errOf(svc.createTeam(o.id, org.id, 'T10'))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402, extra: { details: { limit: 'teams', max: 10 } } });
  });

  it('roles: MEMBER gets 403 COMPANY_ROLE on management; ADMIN manages but cannot transfer, rename or delete', async () => {
    const o = await mk();
    const adm = await mk();
    const mem = await mk();
    const org = await svc.create(o.id, 'Acme');
    await join(o, org.id, adm, 'ADMIN');
    await join(o, org.id, mem);
    for (const p of [
      () => svc.invite(mem.id, org.id, { email: 'x@volt.test' }),
      () => svc.createTeam(mem.id, org.id, 'T'),
      () => svc.members(mem.id, org.id),
      () => svc.invites(mem.id, org.id),
      () => svc.setRole(mem.id, org.id, adm.id, 'MEMBER'),
      () => svc.removeMember(mem.id, org.id, adm.id),
    ]) {
      expect(await errOf(p())).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    }
    // Member overview: name and plan, no usage.
    const ov = await svc.overview(mem.id, org.id);
    expect(ov).toMatchObject({ name: 'Acme', plan: 'BUSINESS', state: 'trial' });
    expect('usage' in ov).toBe(false);
    // Admin: invite, team, members.
    await svc.invite(adm.id, org.id, { email: 'y@volt.test' });
    await svc.createTeam(adm.id, org.id, 'AdminTeam');
    expect((await svc.members(adm.id, org.id)).members).toHaveLength(3);
    for (const p of [
      () => svc.transferOwnership(adm.id, org.id, adm.id),
      () => svc.rename(adm.id, org.id, 'X'),
      () => svc.remove(adm.id, org.id),
    ]) {
      expect(await errOf(p())).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    }
    // Outsider: 404.
    const out = await mk();
    expect(await errOf(svc.overview(out.id, org.id))).toMatchObject({ code: 'NOT_COMPANY_MEMBER', status: 404 });
  });

  it('old-desktop POST /teams: no company creates one (trial); OWNER/ADMIN add to theirs; MEMBER 403', async () => {
    const o = await mk();
    const adm = await mk();
    const mem = await mk();
    const t1 = await svc.createTeamForCaller(o.id, 'Rocket');
    const org = await prisma.organization.findFirstOrThrow({ where: { ownerId: o.id } });
    expect(org.name).toBe('Rocket');
    expect(t1.organizationId).toBe(org.id);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } })).status).toBe('TRIALING');
    await join(o, org.id, adm, 'ADMIN');
    await join(o, org.id, mem);
    expect((await svc.createTeamForCaller(adm.id, 'Second')).organizationId).toBe(org.id);
    expect(await errOf(svc.createTeamForCaller(mem.id, 'Nope'))).toMatchObject({ code: 'COMPANY_ROLE', status: 403 });
    expect(await prisma.organization.count()).toBe(1);
  });

  it('remove from company: all company team seats go, own invites revoked, a team they owned goes to the company owner', async () => {
    const o = await mk();
    const adm = await mk();
    const org = await svc.create(o.id, 'Acme');
    await join(o, org.id, adm, 'ADMIN');
    const tO = await svc.createTeam(o.id, org.id, 'Owners');
    const tA = await svc.createTeam(adm.id, org.id, 'AdminOwned');
    await svc.addTeamMember(o.id, org.id, tO.id, adm.id, TeamRole.EDITOR);
    await svc.invite(adm.id, org.id, { email: 'pending@volt.test' });
    // Owner cannot be removed.
    expect(await errOf(svc.removeMember(adm.id, org.id, o.id))).toMatchObject({ code: 'CANNOT_REMOVE_COMPANY_OWNER', status: 409 });
    await svc.removeMember(o.id, org.id, adm.id);
    expect(await prisma.teamMember.count({ where: { userId: adm.id } })).toBe(0);
    expect(await prisma.organizationMember.findUnique({ where: { userId: adm.id } })).toBeNull();
    expect(await prisma.teamInvite.count({ where: { createdBy: adm.id } })).toBe(0);
    const ta = await prisma.team.findUniqueOrThrow({ where: { id: tA.id } });
    expect(ta.ownerId).toBe(o.id);
    expect(await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: tA.id, userId: o.id } } })).toMatchObject({ role: 'OWNER' });
    const log = await audit.listOrg(org.id);
    expect(log.entries.map((e) => e.action)).toContain('COMPANY_MEMBER_REMOVED');
  });

  it('leave: members can, the owner cannot (409)', async () => {
    const o = await mk();
    const m = await mk();
    const org = await svc.create(o.id, 'Acme');
    await join(o, org.id, m);
    expect(await errOf(svc.leave(o.id, org.id))).toMatchObject({ code: 'CANNOT_REMOVE_COMPANY_OWNER', status: 409 });
    await svc.leave(m.id, org.id);
    expect(await prisma.organizationMember.findUnique({ where: { userId: m.id } })).toBeNull();
  });

  it('guests: flagged in members, hold a seat, cannot be added to a new team; admin self-join is audited', async () => {
    const a = await mk();
    const b = await mk();
    const g = await mk();
    const adm = await mk();
    const orgA = await svc.create(a.id, 'Acme');
    const orgB = await svc.create(b.id, 'Bolt');
    await join(b, orgB.id, g);
    await join(a, orgA.id, adm, 'ADMIN');
    const team = await svc.createTeam(a.id, orgA.id, 'Core');
    const team2 = await svc.createTeam(a.id, orgA.id, 'Other');
    // Grandfathered guest (as left by the migration).
    await prisma.teamMember.create({ data: { teamId: team.id, userId: g.id, role: TeamRole.EDITOR } });
    const list = await svc.members(a.id, orgA.id);
    expect(list.members.find((x) => x.userId === g.id)).toMatchObject({ guest: true, role: null, teams: [{ id: team.id }] });
    expect(list.members.find((x) => x.userId === a.id)).toMatchObject({ guest: false, role: 'OWNER' });
    expect((await svc.seatUsage(orgA.id)).guests).toBe(1);
    expect(await errOf(svc.addTeamMember(a.id, orgA.id, team2.id, g.id, TeamRole.EDITOR))).toMatchObject({ code: 'GUEST_NOT_ALLOWED', status: 409, extra: { name: g.name } });
    await svc.addTeamMember(adm.id, orgA.id, team2.id, adm.id, TeamRole.EDITOR);
    expect((await audit.listOrg(orgA.id)).entries.map((e) => e.action)).toContain('ADMIN_JOINED_TEAM');
    // Removing a guest removes their seat in this company only.
    await svc.removeMember(a.id, orgA.id, g.id);
    expect(await prisma.teamMember.count({ where: { userId: g.id } })).toBe(0);
    expect(await prisma.organizationMember.findUnique({ where: { userId: g.id } })).toMatchObject({ organizationId: orgB.id });
  });

  it('members list pages by 50 with a cursor', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    const users = await Promise.all(Array.from({ length: 54 }, (_, i) => mk(`bulk${i}`)));
    await prisma.organizationMember.createMany({
      data: users.map((u, i) => ({ organizationId: org.id, userId: u.id, role: OrgRole.MEMBER, joinedAt: new Date(Date.now() + i * 1000) })),
    });
    const p1 = await svc.members(o.id, org.id);
    expect(p1.members).toHaveLength(50);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await svc.members(o.id, org.id, p1.nextCursor);
    expect(p2.members).toHaveLength(5);
    expect(p2.nextCursor).toBeNull();
    const ids = new Set([...p1.members, ...p2.members].map((m) => m.userId));
    expect(ids.size).toBe(55);
  });

  it('transfer ownership: only to an ADMIN; old owner becomes ADMIN', async () => {
    const o = await mk();
    const adm = await mk();
    const mem = await mk();
    const org = await svc.create(o.id, 'Acme');
    await join(o, org.id, adm, 'ADMIN');
    await join(o, org.id, mem);
    expect(await errOf(svc.transferOwnership(o.id, org.id, mem.id))).toMatchObject({ code: 'COMPANY_ROLE', status: 409 });
    await svc.transferOwnership(o.id, org.id, adm.id);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).ownerId).toBe(adm.id);
    expect(await prisma.organizationMember.findUnique({ where: { userId: adm.id } })).toMatchObject({ role: 'OWNER' });
    expect(await prisma.organizationMember.findUnique({ where: { userId: o.id } })).toMatchObject({ role: 'ADMIN' });
  });

  it('delete: refused while a Stripe subscription is live; then soft-deletes, frees members, keeps the log', async () => {
    const o = await mk();
    const m = await mk();
    const org = await svc.create(o.id, 'Acme');
    await join(o, org.id, m);
    const team = await svc.createTeam(o.id, org.id, 'Core');
    const ws = await prisma.workspace.create({ data: { name: 'W', ownerTeamId: team.id } });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { billingSubscriptionId: 'sub_live', status: SubscriptionStatus.ACTIVE } });
    expect(await errOf(svc.remove(o.id, org.id))).toMatchObject({ code: 'SUBSCRIPTION_ACTIVE', status: 409 });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: SubscriptionStatus.CANCELED } });
    await svc.remove(o.id, org.id);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).deletedAt).not.toBeNull();
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id } })).toBe(0);
    const w = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    expect(w.deletedAt).not.toBeNull();
    expect(w.ownerUserId).toBe(o.id);
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, action: 'COMPANY_DELETED' } })).toBe(1);
    // Both can start or join another company now.
    await svc.create(m.id, 'Next');
  });

  it('audit log: 50 per page with a cursor; a plan without the audit log is refused by the controller rule', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    for (let i = 0; i < 55; i++) await svc.rename(o.id, org.id, `Acme ${i}`);
    const p1 = await audit.listOrg(org.id);
    expect(p1.entries).toHaveLength(50);
    const p2 = await audit.listOrg(org.id, p1.nextCursor);
    expect(p2.entries).toHaveLength(7); // 55 renames + created + trial started
    expect(p2.nextCursor).toBeNull();
    const ent = new EntitlementService();
    expect(ent.hasFeature(await ent.forOrg(prisma, org.id), 'auditLog')).toBe(true);
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { plan: PlanTier.PRO } });
    expect(ent.hasFeature(await ent.forOrg(prisma, org.id), 'auditLog')).toBe(false);
  });

  it('audit write fails → the action rolls back (same transaction)', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    const broken = new AuditService();
    broken.recordOrg = async () => {
      throw new Error('audit down');
    };
    const svc2 = new CompanyService(undefined, broken, new EntitlementService());
    await expect(svc2.rename(o.id, org.id, 'Renamed')).rejects.toThrow('audit down');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).name).toBe('Acme');
  });

  it('retention: entries older than the plan retention are pruned on insert', async () => {
    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    await prisma.auditLogEntry.create({
      data: { organizationId: org.id, action: 'COMPANY_RENAMED', createdAt: new Date(Date.now() - 400 * 86_400_000) },
    });
    await svc.rename(o.id, org.id, 'Later');
    expect(await prisma.auditLogEntry.count({ where: { organizationId: org.id, createdAt: { lt: new Date(Date.now() - 365 * 86_400_000) } } })).toBe(0);
  });

  it('desktop paths via TeamService: POST /teams makes a company, team invites use company seats, accept enforces one company', async () => {
    const teams = new TeamService(undefined, new EntitlementService(), svc);
    const o = await mk();
    const other = await mk();
    const u = await mk();
    const team = await teams.create(o.id, 'Desk');
    expect(team.organizationId).toBeTruthy();
    const orgB = await svc.create(other.id, 'Bolt');
    await join(other, orgB.id, u);
    const inv = await teams.invite(o.id, team.id, u.email, 'EDITOR');
    expect(await errOf(teams.acceptInvite(u.id, inv.code, u.email))).toMatchObject({ code: 'ALREADY_IN_COMPANY', status: 409, extra: { company: 'Bolt' } });
    await svc.leave(u.id, orgB.id);
    const res = await teams.acceptInvite(u.id, inv.code, u.email);
    expect(res).toMatchObject({ teamId: team.id, alreadyMember: false });
    expect(await prisma.organizationMember.findUnique({ where: { userId: u.id } })).toMatchObject({ organizationId: team.organizationId });
    // Team invites count against the company's seats: 2 used, 8 more fit in the trial, the 11th is refused.
    for (let i = 0; i < 8; i++) await teams.invite(o.id, team.id, `t${i}@volt.test`, 'VIEWER');
    expect(await errOf(teams.invite(o.id, team.id, 'over@volt.test', 'VIEWER'))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
    // Team audit rows carry the company.
    expect(await prisma.auditLogEntry.count({ where: { teamId: team.id, organizationId: team.organizationId, action: 'MEMBER_INVITED' } })).toBe(9);
  });
  it('desktop team rows carry an additive guest flag (member not in the team\'s company)', async () => {
    const teams = new TeamService(undefined, new EntitlementService(), svc);
    const a = await mk();
    const b = await mk();
    const g = await mk();
    const m = await mk();
    const orgA = await svc.create(a.id, 'Acme');
    const orgB = await svc.create(b.id, 'Bolt');
    await join(b, orgB.id, g);
    const team = await svc.createTeam(a.id, orgA.id, 'Core');
    await join(a, orgA.id, m, 'MEMBER', team.id);
    await prisma.teamMember.create({ data: { teamId: team.id, userId: g.id, role: TeamRole.EDITOR } });
    const detail = await teams.getDetail(a.id, team.id);
    const flags = Object.fromEntries(detail.members.map((x) => [x.userId, x.guest]));
    expect(flags).toEqual({ [a.id]: false, [m.id]: false, [g.id]: true });
    // The membership used for the flag is not sent; the user shape is unchanged.
    expect(Object.keys(detail.members[0]!.user).sort()).toEqual(['email', 'id', 'name']);
    const listed = (await teams.list(g.id)).find((t) => t.id === team.id)!;
    expect(listed.members.find((x) => x.userId === g.id)!.guest).toBe(true);
    // A team without a company has no guests.
    const legacy = await prisma.team.create({ data: { name: 'Old', ownerId: b.id } });
    await prisma.teamMember.create({ data: { teamId: legacy.id, userId: b.id, role: TeamRole.OWNER } });
    expect((await teams.getDetail(b.id, legacy.id)).members[0]!.guest).toBe(false);
  });
  it('second review should-fix 4: add-to-team racing removal never leaves the removed member in a team (10 rounds)', async () => {
    const bad: string[] = [];
    for (let r = 0; r < 10; r++) {
      const o = await mk();
      const adm = await mk();
      const x = await mk();
      const org = await svc.create(o.id, `Race${r}`);
      await join(o, org.id, adm, 'ADMIN');
      await join(o, org.id, x);
      const team = await svc.createTeam(o.id, org.id, 'T');
      await Promise.allSettled([svc.addTeamMember(adm.id, org.id, team.id, x.id, TeamRole.EDITOR), svc.removeMember(o.id, org.id, x.id)]);
      const inCompany = await prisma.organizationMember.findUnique({ where: { userId: x.id } });
      const seats = await prisma.teamMember.count({ where: { userId: x.id, teamId: team.id } });
      if (!inCompany && seats > 0) bad.push(`round ${r}: removed but still in the team`);
    }
    expect(bad).toEqual([]);
  });
});
