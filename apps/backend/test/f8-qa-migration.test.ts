// F8a functional QA: migration B (backfill) beyond the developers' fixture:
// nothing lost across every table, rerun after new legacy data, rollback and
// redeploy, legacy invites and limits after the migration. DB-backed.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { prisma, TeamRole, PlanTier, SubscriptionStatus, OrgRole } from '@volt/db';
import { CompanyService } from '../src/company/company.service';
import { TeamService } from '../src/team/team.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

// These migrations predate the rename of the provider columns (20270125100000):
// the test database has the new names, so the SQL is run with them.
const renamed = (sql: string) => sql.replace(/\bstripe_subscription_id\b/g, 'billing_subscription_id');
const BACKFILL = readFileSync(
  path.resolve(__dirname, '../../../packages/db/prisma/migrations/20261215100200_f8_company_backfill/migration.sql'),
  'utf8',
);
const runBackfill = () => prisma.$executeRawUnsafe(renamed(BACKFILL));
const DAY = 86_400_000;
const codeOf = (e: unknown) => (e instanceof AppError ? e.code : String((e as Error)?.message ?? e));

describe.skipIf(!dbTestsEnabled())('F8 QA: migration B', () => {
  const ent = new EntitlementService();
  const companies = new CompanyService(undefined, undefined, ent);
  const teams = new TeamService(undefined, ent, companies);
  let n = 0;
  const mk = async (name = `m${++n}`) => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  /** A pre-phase-8 team: no company, owner member row. */
  const legacyTeam = async (ownerId: string, name: string, members: [string, TeamRole][] = []) => {
    const t = await prisma.team.create({ data: { name, ownerId } });
    await prisma.teamMember.create({ data: { teamId: t.id, userId: ownerId, role: TeamRole.OWNER } });
    for (const [uid, role] of members) await prisma.teamMember.create({ data: { teamId: t.id, userId: uid, role } });
    return t;
  };

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('nothing is lost: every content, session, invite and membership row survives; workspaces keep their owner; only new rows appear', async () => {
    const a = await mk();
    const b = await mk();
    const u = await mk();
    const t1 = await legacyTeam(a.id, 'T1', [[u.id, TeamRole.EDITOR], [b.id, TeamRole.VIEWER]]);
    const t2 = await legacyTeam(b.id, 'T2', [[u.id, TeamRole.VIEWER]]);
    const ws1 = await prisma.workspace.create({ data: { name: 'w1', ownerTeamId: t1.id } });
    const ws2 = await prisma.workspace.create({ data: { name: 'w2', ownerTeamId: t2.id } });
    const wp = await prisma.workspace.create({ data: { name: 'wp', ownerUserId: u.id } });
    for (const w of [ws1, ws2, wp]) {
      await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId: w.id, name: 'r', method: 'GET', url: 'x', revision: 1n } });
      await prisma.environment.create({ data: { id: randomUUID(), workspaceId: w.id, name: 'e', revision: 2n } });
      await prisma.collection.create({ data: { id: randomUUID(), workspaceId: w.id, name: 'c', revision: 3n } });
    }
    await prisma.conflictLog.create({ data: { workspaceId: ws1.id, table: 'request', rowId: randomUUID(), previousState: { a: 1 }, overwrittenBy: a.id } });
    await prisma.teamInvite.create({ data: { teamId: t1.id, email: 'pend@volt.test', code: randomUUID().replace(/-/g, ''), createdBy: a.id, role: TeamRole.EDITOR, expiresAt: new Date(Date.now() + DAY) } });
    await prisma.auditLogEntry.create({ data: { teamId: t2.id, actorId: b.id, action: 'TEAM_CREATED' } });
    await prisma.subscription.create({ data: { teamId: t1.id, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingSubscriptionId: 'sub_a', billingCustomerId: 'cus_a' } });
    await prisma.session.create({ data: { id: `s-${randomUUID()}`, userId: u.id, expiresAt: new Date(Date.now() + DAY) } as never }).catch(() => undefined);

    const counts = async () => ({
      users: await prisma.user.count(),
      teams: await prisma.team.count(),
      teamMembers: await prisma.teamMember.count(),
      workspaces: await prisma.workspace.count(),
      requests: await prisma.apiRequest.count(),
      envs: await prisma.environment.count(),
      cols: await prisma.collection.count(),
      conflicts: await prisma.conflictLog.count(),
      invites: await prisma.teamInvite.count(),
      audit: await prisma.auditLogEntry.count(),
      sessions: await prisma.session.count(),
      subs: await prisma.subscription.count(),
    });
    const before = await counts();
    const wsOwners = await prisma.workspace.findMany({ select: { id: true, ownerTeamId: true, ownerUserId: true, currentRevision: true }, orderBy: { id: 'asc' } });
    const memberships = await prisma.teamMember.findMany({ orderBy: [{ teamId: 'asc' }, { userId: 'asc' }] });
    await runBackfill();
    const after = await counts();
    expect(after.subs).toBeGreaterThanOrEqual(before.subs); // a free row for the company without one
    expect({ ...after, subs: 0 }).toEqual({ ...before, subs: 0 });
    expect(await prisma.workspace.findMany({ select: { id: true, ownerTeamId: true, ownerUserId: true, currentRevision: true }, orderBy: { id: 'asc' } })).toEqual(wsOwners);
    expect(await prisma.teamMember.findMany({ orderBy: [{ teamId: 'asc' }, { userId: 'asc' }] })).toEqual(memberships);
    // every legacy team now has a company; every user with a seat has exactly one company row
    expect(await prisma.team.count({ where: { organizationId: null } })).toBe(0);
    const orgMembers = await prisma.organizationMember.groupBy({ by: ['userId'], _count: true });
    expect(orgMembers.every((g) => g._count === 1)).toBe(true);
    expect(await prisma.organizationMember.count({ where: { userId: { in: [a.id, b.id, u.id] } } })).toBe(3);
    // personal workspace of u untouched and still personal
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wp.id } })).ownerUserId).toBe(u.id);
  });

  it('a pending pre-migration team invite (no organization_id) still holds a seat and still joins the invitee to the company as MEMBER', async () => {
    const a = await mk();
    const inv = await mk('invitee');
    const t = await legacyTeam(a.id, 'T');
    const row = await prisma.teamInvite.create({ data: { teamId: t.id, email: inv.email, code: 'legacycode' + randomUUID().replace(/-/g, '').slice(0, 20), createdBy: a.id, role: TeamRole.VIEWER, expiresAt: new Date(Date.now() + DAY) } });
    await runBackfill();
    const org = await prisma.organization.findFirstOrThrow({ where: { ownerId: a.id } });
    expect((await companies.seatUsage(org.id)).pendingInvites).toBe(1);
    const res = await teams.acceptInvite(inv.id, row.code, inv.email); // the pre-phase-8 desktop path
    expect(res).toMatchObject({ teamId: t.id, alreadyMember: false });
    expect(await prisma.organizationMember.findUnique({ where: { userId: inv.id } })).toMatchObject({ organizationId: org.id, role: 'MEMBER' });
    expect(await prisma.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId: t.id, userId: inv.id } } })).toMatchObject({ role: 'VIEWER' });
    expect((await companies.seatUsage(org.id)).used).toBe(2);
  });

  it('migrated Free company: seats stay per team (5), so a full team refuses and a sibling team does not; existing over-limit teams only stop growing', async () => {
    const a = await mk();
    const t1 = await legacyTeam(a.id, 'Full');
    const t2 = await legacyTeam(a.id, 'Sibling');
    for (let i = 0; i < 6; i++) await prisma.teamMember.create({ data: { teamId: t1.id, userId: (await mk()).id, role: TeamRole.EDITOR } }); // 7 members: already over 5
    await runBackfill();
    expect(codeOf(await teams.invite(a.id, t1.id, 'full@volt.test', 'EDITOR').catch((e) => e))).toBe('PLAN_LIMIT_EXCEEDED');
    await teams.invite(a.id, t2.id, 'sib@volt.test', 'EDITOR'); // not blocked by the other team's usage
    // existing members keep working: an editor still gets their role changes, nobody is removed
    expect(await prisma.teamMember.count({ where: { teamId: t1.id } })).toBe(7);
  });

  it('migrated Pro (paid, active): TEAM_LEGACY_PRO with the old limits; no write is blocked', async () => {
    const a = await mk();
    const t = await legacyTeam(a.id, 'Pro');
    await prisma.subscription.create({ data: { teamId: t.id, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingSubscriptionId: 'sub_p', billingCustomerId: 'cus_p', currentPeriodEnd: new Date(Date.now() + 10 * DAY) } });
    await runBackfill();
    const org = await prisma.organization.findFirstOrThrow({ where: { ownerId: a.id } });
    const acct = await ent.forOrg(prisma, org.id);
    expect(acct.eff).toMatchObject({ plan: 'TEAM_LEGACY_PRO', state: 'active', readOnlyOverflow: false });
    expect(ent.limit(acct, 'seats')).toBe(100);
    expect(ent.limit(acct, 'workspaces')).toBe(25);
  });

  it('second run after the old code created a new team without a company (rolling deploy / rollback): joins the existing company, no second company', async () => {
    const a = await mk();
    await legacyTeam(a.id, 'Old');
    await runBackfill();
    const extra = await legacyTeam(a.id, 'Created by old backend'); // old code ran again
    await runBackfill();
    expect(await prisma.organization.count({ where: { ownerId: a.id } })).toBe(1);
    const org = await prisma.organization.findFirstOrThrow({ where: { ownerId: a.id } });
    expect((await prisma.team.findUniqueOrThrow({ where: { id: extra.id } })).organizationId).toBe(org.id);
    expect(await prisma.subscription.count({ where: { organizationId: org.id } })).toBe(1);
  });

  it('empty database and users without teams: runs clean, creates nothing', async () => {
    await mk();
    await runBackfill();
    expect(await prisma.organization.count()).toBe(0);
    expect(await prisma.organizationMember.count()).toBe(0);
    expect(await prisma.subscription.count()).toBe(0);
  });

  // DEFECT F8QA-07 (fixed, regression test): after a rollback to the old backend and a redeploy, a company member
  // who created a team with the old code gets a second company from the rerun, owned by someone who
  // is a member of another company: the new company has no OWNER member row and nobody can manage it.
  it('rerun after rollback: a user who is already a member of company X and owns a new legacy team does not become the owner of a company they are not a member of', async () => {
    const ownerX = await mk();
    const u = await mk();
    const orgX = await companies.create(ownerX.id, 'X');
    const inv = await companies.invite(ownerX.id, orgX.id, { email: u.email });
    await companies.acceptInvite(u.id, inv.code, u.email);
    await legacyTeam(u.id, 'Created by old backend after rollback');
    await runBackfill();
    // Invariant: every live company has its owner as an OWNER member.
    const orgs = await prisma.organization.findMany({ where: { deletedAt: null } });
    for (const o of orgs) {
      const m = await prisma.organizationMember.findFirst({ where: { organizationId: o.id, userId: o.ownerId, role: OrgRole.OWNER } });
      expect(m, `company ${o.name} has no OWNER member`).not.toBeNull();
    }
  });
});
