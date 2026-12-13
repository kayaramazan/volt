// F8 review #2: account deletion with companies (organizations.owner_id is RESTRICT).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, SubscriptionStatus } from '@volt/db';
import { UserService } from '../src/user/user.service';
import { CompanyService } from '../src/company/company.service';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F8 delete account with companies', () => {
  const users = new UserService();
  const companies = new CompanyService();
  let n = 0;
  const mk = async () => {
    const name = `d${++n}`;
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name };
  };
  const gone = async (id: string) => (await prisma.user.findUnique({ where: { id } })) === null;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('solo company owner (trial, solo team, own invite): deleted with the company', async () => {
    const o = await mk();
    const team = await companies.createTeamForCaller(o.id, 'Solo');
    await companies.invite(o.id, team.organizationId!, { email: 'later@volt.test' });
    await users.deleteAccount(o.id);
    expect(await gone(o.id)).toBe(true);
    expect(await prisma.organization.count()).toBe(0);
    expect(await prisma.subscription.count()).toBe(0);
    expect(await prisma.team.count()).toBe(0);
  });

  it('already soft-deleted company: deleted', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Gone');
    await companies.remove(o.id, org.id);
    await users.deleteAccount(o.id);
    expect(await gone(o.id)).toBe(true);
    expect(await prisma.organization.count()).toBe(0);
  });

  it('live company with other members: 409, transfer first; nothing deleted', async () => {
    const o = await mk();
    const m = await mk();
    const org = await companies.create(o.id, 'Acme');
    const inv = await companies.invite(o.id, org.id, { email: m.email });
    await companies.acceptInvite(m.id, inv.code, m.email);
    expect(await errOf(users.deleteAccount(o.id))).toMatchObject({ code: 'CANNOT_REMOVE_COMPANY_OWNER', status: 409 });
    expect(await gone(o.id)).toBe(false);
    // A plain member can delete their account.
    await users.deleteAccount(m.id);
    expect(await gone(m.id)).toBe(true);
  });

  it('live Stripe subscription (company or personal): 409 SUBSCRIPTION_ACTIVE', async () => {
    const o = await mk();
    const org = await companies.create(o.id, 'Paid');
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { billingSubscriptionId: 'sub_c', status: SubscriptionStatus.ACTIVE } });
    expect(await errOf(users.deleteAccount(o.id))).toMatchObject({ code: 'SUBSCRIPTION_ACTIVE', status: 409 });
    await prisma.subscription.update({ where: { organizationId: org.id }, data: { status: SubscriptionStatus.CANCELED } });

    await prisma.subscription.create({ data: { userId: o.id, billingSubscriptionId: 'sub_p', status: SubscriptionStatus.PAST_DUE } });
    expect(await errOf(users.deleteAccount(o.id))).toMatchObject({ code: 'SUBSCRIPTION_ACTIVE', status: 409 });
    await prisma.subscription.update({ where: { userId: o.id }, data: { status: SubscriptionStatus.CANCELED } });

    await users.deleteAccount(o.id);
    expect(await gone(o.id)).toBe(true);
  });

  it('user with no company: unchanged behaviour', async () => {
    const u = await mk();
    await users.deleteAccount(u.id);
    expect(await gone(u.id)).toBe(true);
  });
});
