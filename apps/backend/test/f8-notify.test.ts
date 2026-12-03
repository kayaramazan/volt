// F8-04: every path that changes an account's plan state or membership sends
// exactly one SSE `account` notification after its commit.
import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { CompanyService } from '../src/company/company.service';
import { AccountNotifier, type AccountTarget } from '../src/company/account-notifier';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { setStripeClientForTests } from '../src/billing/stripe.client';
import { dbTestsEnabled } from './db-guard';

describe.skipIf(!dbTestsEnabled())('F8 account notifications', () => {
  const sent: AccountTarget[] = [];
  const notifier = AccountNotifier.using({
    notifyAccountChanged: async (t) => {
      sent.push(t);
      return 0;
    },
    broadcastWorkspaces: (ids) => {
      sent.push({ workspaceIds: ids });
      return ids.length;
    },
  });
  const audit = new AuditService();
  const ent = new EntitlementService();
  const svc = new CompanyService(undefined, audit, ent, notifier);
  const billing = new AccountBillingService(svc, ent, audit, notifier);
  const remote: Record<string, unknown> = {};
  let n = 0;
  const mk = async () => {
    const name = `n${++n}`;
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name };
  };
  /** Runs `fn`, returns what it notified. */
  const during = async (fn: () => Promise<unknown>) => {
    sent.length = 0;
    await fn();
    return [...sent];
  };

  beforeAll(() => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
    process.env.STRIPE_PRICE_BUSINESS_MONTHLY = 'price_bm';
    setStripeClientForTests({
      subscriptions: {
        retrieve: async (id: string) => structuredClone(remote[id]),
        update: async (id: string, p: { items: { quantity: number }[] }) => {
          (remote[id] as { items: { data: { quantity: number }[] } }).items.data[0]!.quantity = p.items[0]!.quantity;
          return remote[id];
        },
      },
    });
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
  });
  afterAll(async () => {
    setStripeClientForTests(null);
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('member add (accept), role change, team member add/remove, remove, leave: one org event each', async () => {
    const o = await mk();
    const a = await mk();
    const b = await mk();
    const org = await svc.create(o.id, 'Acme');
    const team = await svc.createTeam(o.id, org.id, 'Core');
    const ev = [{ organizationId: org.id }];
    const inv = await svc.invite(o.id, org.id, { email: a.email });
    expect(await during(() => svc.acceptInvite(a.id, inv.code, a.email))).toEqual(ev);
    const inv2 = await svc.invite(o.id, org.id, { email: b.email });
    await svc.acceptInvite(b.id, inv2.code, b.email);
    expect(await during(() => svc.setRole(o.id, org.id, a.id, 'ADMIN'))).toEqual(ev);
    expect(await during(() => svc.setRole(o.id, org.id, a.id, 'ADMIN'))).toEqual([]); // unchanged
    expect(await during(() => svc.addTeamMember(o.id, org.id, team.id, a.id, TeamRole.EDITOR))).toEqual(ev);
    expect(await during(() => svc.removeTeamMember(o.id, org.id, team.id, a.id))).toEqual(ev);
    expect(await during(() => svc.removeMember(o.id, org.id, a.id))).toEqual(ev);
    expect(await during(() => svc.leave(b.id, org.id))).toEqual(ev);
  });

  it('transfer and delete: transfer notifies the company; delete notifies the workspaces it had', async () => {
    const o = await mk();
    const a = await mk();
    const org = await svc.create(o.id, 'Acme');
    const inv = await svc.invite(o.id, org.id, { email: a.email, orgRole: 'ADMIN' });
    await svc.acceptInvite(a.id, inv.code, a.email);
    expect(await during(() => svc.transferOwnership(o.id, org.id, a.id))).toEqual([{ organizationId: org.id }]);
    const team = await svc.createTeam(a.id, org.id, 'Core');
    const ws = await prisma.workspace.create({ data: { name: 'W', ownerTeamId: team.id } });
    expect(await during(() => svc.remove(a.id, org.id))).toEqual([{ workspaceIds: [ws.id] }]);
  });

  it('trial start, webhook/refresh sync and seat change: one account event each', async () => {
    const u = await mk();
    expect(await during(() => billing.startUserTrial(u.id))).toEqual([{ userId: u.id }]);

    const o = await mk();
    const org = await svc.create(o.id, 'Acme');
    remote.sub_1 = {
      id: 'sub_1',
      status: 'active',
      customer: 'cus_1',
      metadata: { accountKind: 'org', accountId: org.id },
      cancel_at_period_end: false,
      trial_end: null,
      items: { data: [{ id: 'si_1', quantity: 2, price: { id: 'price_bm' }, current_period_end: Math.floor(Date.now() / 1000) + 86_400 }] },
    };
    expect(
      await during(() => billing.handleEvent({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1', metadata: {} } } } as never)),
    ).toEqual([{ organizationId: org.id }]);
    // Unchanged state on refresh: no event.
    expect(await during(() => billing.refresh(o.id, 'org', org.id))).toEqual([]);
    expect(await during(() => billing.setSeats(o.id, 'org', org.id, 3))).toEqual([{ organizationId: org.id }]);
  });
});
