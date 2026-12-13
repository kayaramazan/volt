// F8 migration B (packages/db/prisma/migrations/20261215100200_f8_company_backfill):
// one company per owner, primary company for members, subscriptions, audit
// rows, the multi-paid report, and a second run that changes nothing.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prisma, TeamRole, PlanTier, SubscriptionStatus, AuditAction } from '@volt/db';
import { dbTestsEnabled } from './db-guard';

// These migrations predate the rename of the provider columns (20270125100000):
// the test database has the new names, so the SQL is run with them.
const renamed = (sql: string) => sql.replace(/\bstripe_subscription_id\b/g, 'billing_subscription_id');
const BACKFILL = readFileSync(
  path.resolve(
    __dirname,
    '../../../packages/db/prisma/migrations/20261215100200_f8_company_backfill/migration.sql',
  ),
  'utf8',
);
const runBackfill = () => prisma.$executeRawUnsafe(renamed(BACKFILL));
// ever_paid_at backfill: the UPDATE after the ADD COLUMN (the column exists in the test DB).
const EVER_PAID = readFileSync(
  path.resolve(__dirname, '../../../packages/db/prisma/migrations/20261215100300_f8_ever_paid/migration.sql'),
  'utf8',
);
const runEverPaid = () => prisma.$executeRawUnsafe(renamed(EVER_PAID.slice(EVER_PAID.indexOf('UPDATE "subscriptions"'))));

describe.skipIf(!dbTestsEnabled())('F8 migration B backfill', () => {
  const ids: Record<string, string> = {};
  const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    for (const n of ['a', 'b', 'u', 'v', 'p']) {
      ids[n] = (await prisma.user.create({ data: { email: `${n}@volt.test`, passwordHash: 'x', name: n } })).id;
    }
    // Owner A owns two teams (T1 older). Owner B owns T3.
    const t1 = await prisma.team.create({ data: { name: 'Acme', ownerId: ids.a, createdAt: day(1) } });
    const t2 = await prisma.team.create({ data: { name: 'Acme Two', ownerId: ids.a, createdAt: day(2) } });
    const t3 = await prisma.team.create({ data: { name: 'Bolt', ownerId: ids.b, createdAt: day(3) } });
    const t4 = await prisma.team.create({ data: { name: 'Pastdue', ownerId: ids.p, createdAt: day(4) } });
    Object.assign(ids, { t1: t1.id, t2: t2.id, t3: t3.id, t4: t4.id });
    await prisma.teamMember.createMany({
      data: [
        { teamId: t1.id, userId: ids.a, role: TeamRole.OWNER, joinedAt: day(1) },
        { teamId: t2.id, userId: ids.a, role: TeamRole.OWNER, joinedAt: day(2) },
        { teamId: t3.id, userId: ids.b, role: TeamRole.OWNER, joinedAt: day(3) },
        { teamId: t4.id, userId: ids.p, role: TeamRole.OWNER, joinedAt: day(4) },
        // B joined A's team before owning T3: B's primary is still B's own company.
        { teamId: t1.id, userId: ids.b, role: TeamRole.EDITOR, joinedAt: day(0) },
        // U is in two owners' teams; earliest joinedAt (T3) decides.
        { teamId: t3.id, userId: ids.u, role: TeamRole.EDITOR, joinedAt: day(5) },
        { teamId: t1.id, userId: ids.u, role: TeamRole.VIEWER, joinedAt: day(6) },
        { teamId: t2.id, userId: ids.v, role: TeamRole.EDITOR, joinedAt: day(7) },
      ],
    });
    await prisma.workspace.createMany({
      data: [t1, t2, t3].map((t) => ({ name: `W ${t.name}`, ownerTeamId: t.id })),
    });
    await prisma.workspace.create({ data: { name: 'Personal', ownerUserId: ids.u } });
    await prisma.subscription.createMany({
      data: [
        { teamId: t1.id, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingSubscriptionId: 'sub_1', billingCustomerId: 'cus_1', currentPeriodEnd: day(30) },
        { teamId: t2.id, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingSubscriptionId: 'sub_2', billingCustomerId: 'cus_2', currentPeriodEnd: day(40) },
        // Old code writes plan FREE on past_due; still a paying customer in grace.
        { teamId: t4.id, plan: PlanTier.FREE, status: SubscriptionStatus.PAST_DUE, billingSubscriptionId: 'sub_4', billingCustomerId: 'cus_4' },
      ],
    });
    await prisma.auditLogEntry.create({ data: { teamId: t1.id, actorId: ids.a, action: AuditAction.TEAM_CREATED } });
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  const snapshot = async () => ({
    orgs: await prisma.organization.findMany({ orderBy: { id: 'asc' } }),
    members: await prisma.organizationMember.findMany({ orderBy: { id: 'asc' } }),
    teams: await prisma.team.findMany({ orderBy: { id: 'asc' } }),
    teamMembers: await prisma.teamMember.findMany({ orderBy: { id: 'asc' } }),
    workspaces: await prisma.workspace.count(),
    subs: await prisma.subscription.findMany({ orderBy: { id: 'asc' } }),
    audit: await prisma.auditLogEntry.findMany({ orderBy: { id: 'asc' } }),
  });

  it('one company per owner; owner of two teams has both teams in one company', async () => {
    const before = await snapshot();
    await runBackfill();
    const orgs = await prisma.organization.findMany({ include: { teams: true } });
    expect(orgs).toHaveLength(3);
    const a = orgs.find((o) => o.ownerId === ids.a)!;
    expect(a.name).toBe('Acme'); // earliest team
    expect(a.teams.map((t) => t.id).sort()).toEqual([ids.t1, ids.t2].sort());
    expect(orgs.find((o) => o.ownerId === ids.b)!.teams.map((t) => t.id)).toEqual([ids.t3]);

    // Counts unchanged: teams, team members, workspaces.
    const after = await snapshot();
    expect(after.teams).toHaveLength(before.teams.length);
    expect(after.teamMembers).toEqual(before.teamMembers);
    expect(after.workspaces).toBe(before.workspaces);
  });

  it('primary company: owners own theirs; a user in two owners\' teams gets the earliest; the rest stay as guests', async () => {
    await runBackfill();
    const orgOf = async (userId: string) =>
      prisma.organizationMember.findUnique({ where: { userId }, include: { organization: true } });
    expect((await orgOf(ids.a))).toMatchObject({ role: 'OWNER', organization: { ownerId: ids.a } });
    expect((await orgOf(ids.b))).toMatchObject({ role: 'OWNER', organization: { ownerId: ids.b } });
    expect((await orgOf(ids.u))).toMatchObject({ role: 'MEMBER', organization: { ownerId: ids.b } });
    expect((await orgOf(ids.v))).toMatchObject({ role: 'MEMBER', organization: { ownerId: ids.a } });
    // U keeps the viewer seat in A's team (guest).
    expect(await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: ids.t1, userId: ids.u } } })).not.toBeNull();
    expect(await prisma.organizationMember.count()).toBe(5);
  });

  it('subscriptions: one per company, legacy plans, team_id kept, report lists the owner with two paid teams', async () => {
    await runBackfill();
    const aOrg = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.a } });
    const bOrg = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.b } });
    const pOrg = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.p } });

    const aSub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: aOrg.id } });
    // Both active; the later period end wins.
    expect(aSub).toMatchObject({ teamId: ids.t2, plan: 'TEAM_LEGACY_PRO', status: 'ACTIVE', billingSubscriptionId: 'sub_2' });
    const other = await prisma.subscription.findUniqueOrThrow({ where: { teamId: ids.t1 } });
    expect(other).toMatchObject({ organizationId: null, plan: 'PRO', billingSubscriptionId: 'sub_1' });

    expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: bOrg.id } })).toMatchObject({
      teamId: null,
      plan: 'TEAM_LEGACY_FREE',
      status: 'ACTIVE',
    });
    const pSub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: pOrg.id } });
    expect(pSub).toMatchObject({ plan: 'TEAM_LEGACY_PRO', status: 'PAST_DUE' });
    expect(pSub.graceUntil!.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);

    const report = await prisma.$queryRawUnsafe<{ owner_id: string; paid_subscriptions: number }[]>(
      'SELECT owner_id, paid_subscriptions FROM f8_report_multi_paid_owners',
    );
    expect(report).toEqual([{ owner_id: ids.a, paid_subscriptions: 2 }]);

    const audit = await prisma.auditLogEntry.findFirstOrThrow({ where: { teamId: ids.t1 } });
    expect(audit.organizationId).toBe(aOrg.id);
  });

  it('second run changes nothing', async () => {
    await runBackfill();
    const first = await snapshot();
    await runBackfill();
    expect(await snapshot()).toEqual(first);
  });

  it('review #12: a hand-granted Pro team (no Stripe id) stays Pro as TEAM_LEGACY_PRO; incomplete gets no grace', async () => {
    await prisma.subscription.create({ data: { teamId: ids.t3, plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE } });
    await prisma.subscription.update({ where: { teamId: ids.t4 }, data: { status: SubscriptionStatus.INCOMPLETE } });
    await runBackfill();
    const bOrg = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.b } });
    expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: bOrg.id } })).toMatchObject({
      teamId: ids.t3,
      plan: 'TEAM_LEGACY_PRO',
      status: 'ACTIVE',
      billingSubscriptionId: null,
      graceUntil: null,
    });
    const pOrg = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.p } });
    expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: pOrg.id } })).toMatchObject({ status: 'INCOMPLETE', graceUntil: null });
  });

  it('review #7: every F8 foreign key is validated; the company audit index exists and is valid', async () => {
    const fks = await prisma.$queryRawUnsafe<{ conname: string; convalidated: boolean }[]>(
      `SELECT conname, convalidated FROM pg_constraint
        WHERE contype = 'f' AND conname IN ('teams_organization_id_fkey', 'team_invites_organization_id_fkey',
          'subscriptions_user_id_fkey', 'subscriptions_organization_id_fkey', 'subscriptions_team_id_fkey',
          'audit_log_organization_id_fkey', 'audit_log_team_id_fkey')`,
    );
    expect(fks).toHaveLength(7);
    expect(fks.every((f) => f.convalidated)).toBe(true);
    const idx = await prisma.$queryRawUnsafe<{ indisvalid: boolean }[]>(
      `SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relname = 'audit_log_organization_id_created_at_idx'`,
    );
    expect(idx).toEqual([{ indisvalid: true }]);
  });

  it('ever_paid_at backfill: active and pre-F8 lapsed Stripe rows are paid; trial-then-declined, incomplete and hand-granted are not; idempotent', async () => {
    const mkSub = async (data: Record<string, unknown>) => (await prisma.subscription.create({ data: { userId: (await prisma.user.create({ data: { email: `e${Math.random()}@volt.test`, passwordHash: 'x', name: 'e' } })).id, ...data } })).id;
    const active = await mkSub({ plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingSubscriptionId: 'sa' });
    const oldLapsed = await mkSub({ plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, billingSubscriptionId: 'sc' });
    const trialDeclined = await mkSub({ plan: PlanTier.PRO, status: SubscriptionStatus.PAST_DUE, billingSubscriptionId: 'st', trialEndsAt: day(1), currentPeriodEnd: day(31) });
    const incomplete = await mkSub({ plan: PlanTier.PRO, status: SubscriptionStatus.INCOMPLETE, billingSubscriptionId: 'si' });
    const comped = await mkSub({ plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE });
    await runEverPaid();
    const paid = async (id: string) => (await prisma.subscription.findUniqueOrThrow({ where: { id } })).everPaidAt !== null;
    expect([await paid(active), await paid(oldLapsed), await paid(trialDeclined), await paid(incomplete), await paid(comped)]).toEqual([true, true, false, false, false]);
    const first = (await prisma.subscription.findUniqueOrThrow({ where: { id: active } })).everPaidAt;
    await runEverPaid();
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: active } })).everPaidAt).toEqual(first);
  });

  it('XOR: a subscription cannot belong to a user and a company', async () => {
    await runBackfill();
    const org = await prisma.organization.findFirstOrThrow({ where: { ownerId: ids.b } });
    await expect(
      prisma.subscription.update({ where: { organizationId: org.id }, data: { userId: ids.u } }),
    ).rejects.toThrow(/subscriptions_account_xor/);
  });
});
