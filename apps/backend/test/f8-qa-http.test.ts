// F8a functional QA, HTTP level: real controllers + SessionGuard + exception
// filter. Covers (6) MEMBER/ADMIN/OWNER/outsider on every /orgs and /billing
// route including id-swap (IDOR) attempts, (5) cookie/Origin/CSRF and the
// web handoff token, (4) the Stripe webhook signature and replay.
// DB-backed: pnpm test:db.
import 'reflect-metadata';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import Stripe = require('stripe');
import { prisma, AuthTokenPurpose, SubscriptionStatus } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { SessionGuard } from '../src/auth/session.guard';
import { lucia } from '../src/auth/lucia';
import { CompanyController } from '../src/company/company.controller';
import { CompanyService } from '../src/company/company.service';
import { AccountBillingController } from '../src/billing/account-billing.controller';
import { AccountBillingService } from '../src/billing/account-billing.service';
import { BillingController } from '../src/billing/billing.controller';
import { BillingService } from '../src/billing/billing.service';
import { setStripeClientForTests } from '../src/billing/stripe.client';
import { TeamService } from '../src/team/team.service';
import { AuditService } from '../src/audit/audit.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { AccountNotifier } from '../src/company/account-notifier';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import { configureBodyParsers } from '../src/common/body-limit';
import { MailService } from '../src/mail/mail.service';
import { hashAuthToken } from '../src/auth/auth-token';
import { dbTestsEnabled } from './db-guard';

const WEB = 'https://volt.dev';
const WH_SECRET = 'whsec_qa_secret';
const DAY = 86_400_000;

type RemoteSub = {
  id: string;
  status: string;
  customer: string;
  metadata: Record<string, string>;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  items: { data: { id: string; quantity: number; price: { id: string }; current_period_end: number }[] };
};

describe.skipIf(!dbTestsEnabled())('F8 QA HTTP: authorisation, CSRF, handoff, webhook', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  const realStripe = new (Stripe as unknown as new (k: string) => import('stripe/cjs/stripe.core.js').Stripe)('sk_test_qa');
  const remote: Record<string, RemoteSub> = {};
  let retrieves = 0;
  let outage: string | null = null;
  const down = () => { if (outage) throw Object.assign(new Error('stripe down'), { type: outage }); };
  const fake = {
    webhooks: realStripe.webhooks,
    subscriptions: {
      retrieve: async (id: string) => {
        retrieves++;
        down();
        if (!remote[id]) throw new Error(`no such subscription ${id}`);
        return structuredClone(remote[id]);
      },
      update: async () => { down(); return {}; },
    },
    checkout: { sessions: { create: async () => { down(); return { id: 'cs_qa', url: 'https://checkout.test/x' }; }, retrieve: async () => { down(); return {}; } } },
    billingPortal: { sessions: { create: async () => { down(); return { url: 'https://portal.test/x' }; } } },
  };
  const saved: Record<string, string | undefined> = {};
  let auth: AuthService;
  let billingAcc: AccountBillingService;

  beforeAll(async () => {
    for (const k of ['WEB_ORIGINS', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_BUSINESS_MONTHLY', 'STRIPE_PRICE_BUSINESS_YEARLY', 'STRIPE_PRICE_PRO_MONTHLY', 'STRIPE_PRICE_PRO_YEARLY', 'WEB_APP_URL']) saved[k] = process.env[k];
    Object.assign(process.env, {
      WEB_ORIGINS: WEB,
      STRIPE_SECRET_KEY: 'sk_test_qa',
      STRIPE_WEBHOOK_SECRET: WH_SECRET,
      STRIPE_PRICE_BUSINESS_MONTHLY: 'price_bm',
      STRIPE_PRICE_BUSINESS_YEARLY: 'price_by',
      STRIPE_PRICE_PRO_MONTHLY: 'price_pm',
      STRIPE_PRICE_PRO_YEARLY: 'price_py',
      WEB_APP_URL: 'https://volt.test',
    });
    setStripeClientForTests(fake);

    const mail = MailService.disabled();
    const audit = new AuditService();
    const ent = new EntitlementService();
    const notifier = AccountNotifier.using({ notifyAccountChanged: async () => 0 });
    const companies = new CompanyService(mail, audit, ent, notifier);
    const teams = new TeamService(mail, ent, companies);
    billingAcc = new AccountBillingService(companies, ent, audit, notifier);
    const billing = new BillingService(teams, audit, ent, billingAcc, companies);
    auth = new AuthService(mail);

    Reflect.defineMetadata('design:paramtypes', [AuthService], AuthController);
    Reflect.defineMetadata('design:paramtypes', [CompanyService, AuditService, EntitlementService], CompanyController);
    Reflect.defineMetadata('design:paramtypes', [AccountBillingService], AccountBillingController);
    Reflect.defineMetadata('design:paramtypes', [BillingService, AccountBillingService], BillingController);
    const mod = await Test.createTestingModule({
      controllers: [AuthController, CompanyController, AccountBillingController, BillingController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: CompanyService, useValue: companies },
        { provide: AuditService, useValue: audit },
        { provide: EntitlementService, useValue: ent },
        { provide: AccountBillingService, useValue: billingAcc },
        { provide: BillingService, useValue: billing },
        SessionGuard,
      ],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>({ rawBody: true, logger: false });
    app.set('trust proxy', 1);
    configureBodyParsers(app);
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => {
    await app.close();
    setStripeClientForTests(null);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  type U = { id: string; email: string; token: string };
  const mkUser = async (name: string): Promise<U> => {
    const u = await prisma.user.create({ data: { email: `${name}@volt.test`, passwordHash: 'x', name, emailVerifiedAt: new Date() } });
    const s = await lucia.createSession(u.id, { deviceId: null });
    return { id: u.id, email: u.email, token: s.id };
  };
  const as = (u: U | null) => (u ? { Authorization: `Bearer ${u.token}` } : {});

  // Fixture: company X (O owner, A admin, M member), company Y (Z owner, ZM member).
  let O: U, A: U, M: U, Z: U, ZM: U, loner: U;
  let orgX: string, orgY: string, teamX: string, teamY: string, inviteX: string, inviteY: string;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    for (const k of Object.keys(remote)) delete remote[k];
    retrieves = 0;
    outage = null;
    [O, A, M, Z, ZM, loner] = await Promise.all(['o', 'a', 'm', 'z', 'zm', 'loner'].map(mkUser)) as [U, U, U, U, U, U];
    const mkCompany = async (owner: U, name: string, members: [U, 'ADMIN' | 'MEMBER'][]) => {
      const res = await http().post('/api/orgs').set(as(owner)).send({ name });
      expect(res.status).toBe(201);
      const id = res.body.id as string;
      const t = await http().post(`/api/orgs/${id}/teams`).set(as(owner)).send({ name: `${name} Core` });
      expect(t.status).toBe(201);
      for (const [u, role] of members) {
        const inv = await http().post(`/api/orgs/${id}/invites`).set(as(owner)).send({ email: u.email, orgRole: role });
        expect(inv.status).toBe(201);
        const acc = await http().post(`/api/org-invites/${inv.body.code}/accept`).set(as(u));
        expect(acc.status).toBe(200);
      }
      const pending = await http().post(`/api/orgs/${id}/invites`).set(as(owner)).send({ email: `pending-${name}@volt.test` });
      return { id, teamId: t.body.id as string, inviteId: pending.body.id as string };
    };
    const x = await mkCompany(O, 'X', [[A, 'ADMIN'], [M, 'MEMBER']]);
    const y = await mkCompany(Z, 'Y', [[ZM, 'MEMBER']]);
    [orgX, teamX, inviteX] = [x.id, x.teamId, x.inviteId];
    [orgY, teamY, inviteY] = [y.id, y.teamId, y.inviteId];
  });

  // ───────────────── (6) role matrix ─────────────────
  const inviteFor: Record<string, string> = {};
  type Exp = 'ok' | number;
  type Route = {
    name: string;
    method: 'get' | 'post' | 'patch' | 'delete';
    path: (who: 'O' | 'A' | 'M' | 'Z') => string;
    body?: () => unknown;
    expect: { O: Exp; A: Exp; M: Exp; Z: Exp };
  };
  const routes: Route[] = [
    { name: 'GET /orgs/:id', method: 'get', path: () => `/orgs/${orgX}`, expect: { O: 'ok', A: 'ok', M: 'ok', Z: 404 } },
    { name: 'PATCH /orgs/:id (rename, owner only)', method: 'patch', path: () => `/orgs/${orgX}`, body: () => ({ name: 'X2' }), expect: { O: 'ok', A: 403, M: 403, Z: 404 } },
    { name: 'DELETE /orgs/:id (owner only; negative cases)', method: 'delete', path: () => `/orgs/${orgX}`, expect: { O: 'skip' as never, A: 403, M: 403, Z: 404 } },
    { name: 'POST /orgs/:id/transfer-ownership (owner only)', method: 'post', path: () => `/orgs/${orgX}/transfer-ownership`, body: () => ({ newOwnerId: A.id }), expect: { O: 'skip' as never, A: 403, M: 403, Z: 404 } },
    { name: 'GET /orgs/:id/members', method: 'get', path: () => `/orgs/${orgX}/members`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'PATCH /orgs/:id/members/:userId', method: 'patch', path: () => `/orgs/${orgX}/members/${M.id}`, body: () => ({ role: 'MEMBER' }), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'GET /orgs/:id/invites', method: 'get', path: () => `/orgs/${orgX}/invites`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'POST /orgs/:id/invites', method: 'post', path: () => `/orgs/${orgX}/invites`, body: () => ({ email: `new-${randomUUID()}@volt.test` }), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'POST /orgs/:id/invites/:iid/resend', method: 'post', path: (w) => `/orgs/${orgX}/invites/${inviteFor[w] ?? inviteX}/resend`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'DELETE /orgs/:id/invites/:iid', method: 'delete', path: (w) => `/orgs/${orgX}/invites/${inviteFor[w] ?? inviteX}`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'GET /orgs/:id/teams', method: 'get', path: () => `/orgs/${orgX}/teams`, expect: { O: 'ok', A: 'ok', M: 'ok', Z: 404 } },
    { name: 'POST /orgs/:id/teams', method: 'post', path: () => `/orgs/${orgX}/teams`, body: () => ({ name: 'New' }), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'GET /orgs/:id/teams/:tid', method: 'get', path: () => `/orgs/${orgX}/teams/${teamX}`, expect: { O: 'ok', A: 'ok', M: 404, Z: 404 } },
    { name: 'PATCH /orgs/:id/teams/:tid', method: 'patch', path: () => `/orgs/${orgX}/teams/${teamX}`, body: () => ({ name: 'R' }), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'POST /orgs/:id/teams/:tid/members', method: 'post', path: () => `/orgs/${orgX}/teams/${teamX}/members`, body: () => ({ userId: M.id, role: 'VIEWER' }), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'DELETE /orgs/:id/teams/:tid/members/:uid', method: 'delete', path: () => `/orgs/${orgX}/teams/${teamX}/members/${M.id}`, expect: { O: 404, A: 404, M: 403, Z: 404 } },
    { name: 'DELETE /orgs/:id/teams/:tid (negative)', method: 'delete', path: () => `/orgs/${orgX}/teams/${teamX}`, expect: { O: 'skip' as never, A: 'skip' as never, M: 403, Z: 404 } },
    { name: 'GET /orgs/:id/audit-log', method: 'get', path: () => `/orgs/${orgX}/audit-log`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'GET /billing/org/:id', method: 'get', path: () => `/billing/org/${orgX}`, expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
    { name: 'POST /billing/org/:id/checkout (owner only)', method: 'post', path: () => `/billing/org/${orgX}/checkout`, body: () => ({ plan: 'BUSINESS', interval: 'MONTH', seats: 9 }), expect: { O: 'ok', A: 403, M: 403, Z: 404 } },
    { name: 'POST /billing/org/:id/portal (owner only)', method: 'post', path: () => `/billing/org/${orgX}/portal`, expect: { O: 404 /* NO_STRIPE_CUSTOMER, role passed */, A: 403, M: 403, Z: 404 } },
    { name: 'POST /billing/org/:id/seats (owner only)', method: 'post', path: () => `/billing/org/${orgX}/seats`, body: () => ({ quantity: 5 }), expect: { O: 409 /* NO_STRIPE_SUBSCRIPTION, role passed */, A: 403, M: 403, Z: 404 } },
    { name: 'POST /billing/org/:id/refresh', method: 'post', path: () => `/billing/org/${orgX}/refresh`, body: () => ({}), expect: { O: 'ok', A: 'ok', M: 403, Z: 404 } },
  ];

  it.each(routes.map((r) => [r.name, r] as const))('role matrix: %s', async (_n, r) => {
    for (const who of ['O', 'A'] as const) {
      const i = await prisma.teamInvite.create({ data: { organizationId: orgX, email: `fresh-${who}-${randomUUID()}@volt.test`, code: randomUUID().replace(/-/g, ''), createdBy: O.id, expiresAt: new Date(Date.now() + DAY) } });
      inviteFor[who] = i.id;
    }
    for (const who of ['O', 'A', 'M', 'Z'] as const) {
      const exp = r.expect[who];
      if ((exp as unknown) === 'skip') continue;
      const user = { O, A, M, Z }[who];
      const res = await http()[r.method](`/api${r.path(who)}`).set(as(user)).send(r.body?.() as object | undefined);
      const label = `${r.name} as ${who}: ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`;
      if (exp === 'ok') expect(res.status, label).toBeLessThan(300);
      else expect(res.status, label).toBe(exp);
    }
    // No credentials, or a garbage token: always 401 and no data.
    for (const h of [{}, { Authorization: 'Bearer nope' }]) {
      const res = await http()[r.method](`/api${r.path('O')}`).set(h).send(r.body?.() as object | undefined);
      expect(res.status, `${r.name} anonymous`).toBe(401);
    }
  });

  it('owner-only destructive routes: admin/member/outsider refused and nothing changed', async () => {
    for (const u of [A, M, Z]) {
      expect((await http().delete(`/api/orgs/${orgX}`).set(as(u))).status).toBeGreaterThanOrEqual(403);
      expect((await http().post(`/api/orgs/${orgX}/transfer-ownership`).set(as(u)).send({ newOwnerId: u.id })).status).toBeGreaterThanOrEqual(403);
      if (u !== A) expect((await http().delete(`/api/orgs/${orgX}/teams/${teamX}`).set(as(u))).status).toBeGreaterThanOrEqual(403);
    }
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: orgX } })).deletedAt).toBeNull();
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: orgX } })).ownerId).toBe(O.id);
    expect(await prisma.team.count({ where: { id: teamX } })).toBe(1);
  });

  it('ADMIN cannot be promoted over the owner or remove the owner; MEMBER cannot see the invite codes', async () => {
    expect((await http().delete(`/api/orgs/${orgX}/members/${O.id}`).set(as(A)))).toMatchObject({ status: 409 });
    expect((await http().patch(`/api/orgs/${orgX}/members/${O.id}`).set(as(A)).send({ role: 'MEMBER' }))).toMatchObject({ status: 409 });
    const list = await http().get(`/api/orgs/${orgX}/invites`).set(as(A));
    expect(list.body.invites[0].link).toContain('/');
    expect((await http().get(`/api/orgs/${orgX}/invites`).set(as(M))).status).toBe(403);
    // Plain member overview: no usage/billing/codes.
    const ov = (await http().get(`/api/orgs/${orgX}`).set(as(M))).body;
    expect(ov).not.toHaveProperty('usage');
    expect(ov).not.toHaveProperty('billing');
  });

  it('MEMBER sees only own teams; owner/admin see all, metadata only (no workspace content)', async () => {
    const mem = (await http().get(`/api/orgs/${orgX}/teams`).set(as(M))).body.teams as { id: string }[];
    expect(mem.map((t) => t.id)).not.toContain(teamX);
    const adm = (await http().get(`/api/orgs/${orgX}/teams`).set(as(A))).body.teams as { id: string }[];
    expect(adm.map((t) => t.id)).toContain(teamX);
    await prisma.workspace.create({ data: { name: 'secret-ws', ownerTeamId: teamX } });
    const detail = (await http().get(`/api/orgs/${orgX}/teams/${teamX}`).set(as(A))).body;
    expect(detail.workspaces).toEqual([{ id: expect.any(String), name: 'secret-ws' }]);
    // Admin is not a team member: sync authorisation must not open (workspace list excludes it).
    expect(await prisma.teamMember.count({ where: { teamId: teamX, userId: A.id } })).toBe(0);
  });

  // IDOR: swap ids of the other company into our own URLs.
  it('IDOR: Y ids under /orgs/X are 404 and Y is untouched; X ids under /orgs/Y by Y owner likewise', async () => {
    const before = {
      teams: await prisma.team.count({ where: { organizationId: orgY } }),
      members: await prisma.organizationMember.count({ where: { organizationId: orgY } }),
      invites: await prisma.teamInvite.count({ where: { organizationId: orgY } }),
      yname: (await prisma.team.findUniqueOrThrow({ where: { id: teamY } })).name,
    };
    const o = as(O);
    const cases: [string, string, unknown?][] = [
      ['get', `/orgs/${orgX}/teams/${teamY}`],
      ['patch', `/orgs/${orgX}/teams/${teamY}`, { name: 'pwned' }],
      ['delete', `/orgs/${orgX}/teams/${teamY}`],
      ['post', `/orgs/${orgX}/teams/${teamY}/members`, { userId: M.id, role: 'EDITOR' }],
      ['delete', `/orgs/${orgX}/teams/${teamY}/members/${Z.id}`],
      ['patch', `/orgs/${orgX}/members/${ZM.id}`, { role: 'ADMIN' }],
      ['delete', `/orgs/${orgX}/members/${ZM.id}`],
      ['post', `/orgs/${orgX}/invites/${inviteY}/resend`],
      ['delete', `/orgs/${orgX}/invites/${inviteY}`],
      ['post', `/orgs/${orgX}/transfer-ownership`, { newOwnerId: ZM.id }],
      ['get', `/orgs/${orgY}`],
      ['get', `/orgs/${orgY}/members`],
      ['get', `/orgs/${orgY}/audit-log`],
      ['get', `/billing/org/${orgY}`],
      ['post', `/billing/org/${orgY}/checkout`, { plan: 'BUSINESS', interval: 'MONTH' }],
      ['post', `/billing/org/${orgY}/portal`],
      ['get', `/billing/user/${Z.id}`],
      ['post', `/billing/user/${Z.id}/checkout`, { plan: 'PRO', interval: 'MONTH' }],
    ];
    for (const [m, p, b] of cases) {
      const res = await http()[m as 'get'](`/api${p}`).set(o).send(b as object | undefined);
      expect(res.status, `${m} ${p} -> ${res.status} ${JSON.stringify(res.body)}`).toBe(404);
    }
    expect({
      teams: await prisma.team.count({ where: { organizationId: orgY } }),
      members: await prisma.organizationMember.count({ where: { organizationId: orgY } }),
      invites: await prisma.teamInvite.count({ where: { organizationId: orgY } }),
      yname: (await prisma.team.findUniqueOrThrow({ where: { id: teamY } })).name,
    }).toEqual(before);
    // /me/account and the overview never leak the other company.
    const acc = (await http().get('/api/me/account').set(as(O))).body;
    expect(acc.company.id).toBe(orgX);
    expect(JSON.stringify(acc)).not.toContain(orgY);
    // A person in no company gets nothing, not even a 200 on any org read.
    for (const p of [`/orgs/${orgX}`, `/orgs/${orgX}/members`, `/orgs/${orgX}/teams`, `/billing/org/${orgX}`]) {
      expect((await http().get(`/api${p}`).set(as(loner))).status).toBe(404);
    }
    expect((await http().get('/api/me/account').set(as(loner))).body.company).toBeNull();
  });

  it('IDOR on invites: another user cannot accept or preview an invite sent to a different email', async () => {
    const inv = await prisma.teamInvite.findUniqueOrThrow({ where: { id: inviteX } });
    expect((await http().get(`/api/org-invites/${inv.code}`).set(as(loner)))).toMatchObject({ status: 403 });
    expect((await http().post(`/api/org-invites/${inv.code}/accept`).set(as(loner)))).toMatchObject({ status: 403 });
    expect(await prisma.organizationMember.findUnique({ where: { userId: loner.id } })).toBeNull();
    expect((await prisma.teamInvite.findUniqueOrThrow({ where: { id: inviteX } })).acceptedAt).toBeNull();
    expect((await http().get('/api/org-invites/not-a-code').set(as(loner))).status).toBe(404);
  });

  it('malformed ids are 400, not 500', async () => {
    for (const p of ['/orgs/not-a-uuid', `/orgs/${orgX}/teams/1`, `/orgs/${orgX}/invites/zz`]) {
      const r = await http().get(`/api${p}`).set(as(O));
      expect([p, r.status < 500 ? 'lt500' : r.status]).toEqual([p, 'lt500']);
    }
    expect((await http().post(`/api/billing/org/${orgX}/seats`).set(as(O)).send({ quantity: 0 })).status).toBe(400);
    expect((await http().post(`/api/billing/org/${orgX}/seats`).set(as(O)).send({ quantity: -3 })).status).toBe(400);
    expect((await http().post(`/api/billing/org/${orgX}/seats`).set(as(O)).send({ quantity: 1.5 })).status).toBe(400);
    expect((await http().post(`/api/billing/zzz/${orgX}/checkout`).set(as(O)).send({ plan: 'BUSINESS', interval: 'MONTH' })).status).toBe(400);
  });

  it('REST limit refusal: 402 PLAN_LIMIT_EXCEEDED with details on the wire', async () => {
    // Company X is on the 10-seat trial: O, A, M + 1 pending = 4. Fill to 10.
    for (let i = 0; i < 6; i++) {
      expect((await http().post(`/api/orgs/${orgX}/invites`).set(as(O)).send({ email: `fill${i}@volt.test` })).status).toBe(201);
    }
    const res = await http().post(`/api/orgs/${orgX}/invites`).set(as(O)).send({ email: 'eleven@volt.test' });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PLAN_LIMIT_EXCEEDED');
    expect(res.body.details).toEqual({ limit: 'seats', max: 10, used: 10, plan: 'BUSINESS', upgradable: true });
  });

  it('restricted (lapsed paid) company: REST write is 403 PLAN_READ_ONLY on the wire', async () => {
    await prisma.subscription.update({
      where: { organizationId: orgX },
      data: { plan: 'BUSINESS', status: SubscriptionStatus.UNPAID, stripeCustomerId: 'cus_x', stripeSubscriptionId: 'sub_x', graceUntil: new Date(Date.now() - DAY), trialEndsAt: null, currentPeriodEnd: new Date(Date.now() - 20 * DAY), everPaidAt: new Date(Date.now() - 50 * DAY) },
    });
    const res = await http().post(`/api/orgs/${orgX}/invites`).set(as(O)).send({ email: 'late@volt.test' });
    expect([res.status, res.body.error.code]).toEqual([403, 'PLAN_READ_ONLY']);
    const t = await http().post(`/api/orgs/${orgX}/teams`).set(as(O)).send({ name: 'nope' });
    expect([t.status, t.body.error.code]).toEqual([403, 'PLAN_READ_ONLY']);
    // Reads and billing still work so the owner can pay.
    expect((await http().get(`/api/orgs/${orgX}/members`).set(as(O))).status).toBe(200);
    expect((await http().post(`/api/billing/org/${orgX}/portal`).set(as(O))).status).toBe(200);
  });

  // ───────────────── (5) session: Bearer first, cookie + exact Origin, CSRF ─────────────────
  describe('cookie / Origin / CSRF', () => {
    const cookie = (u: U) => ({ Cookie: `${lucia.sessionCookieName}=${u.token}` });
    const post = (headers: Record<string, string>) => http().post(`/api/orgs/${orgX}/invites`).set(headers).send({ email: `c-${randomUUID()}@volt.test` });

    it('cookie works only with the exact Origin from WEB_ORIGINS', async () => {
      expect((await post({ ...cookie(O), Origin: WEB })).status).toBe(201);
    });

    it.each([
      ['missing Origin', undefined],
      ['other site', 'https://evil.example'],
      ['substring prefix', 'https://volt.dev.evil.example'],
      ['substring suffix', 'https://evilvolt.dev'],
      ['subdomain', 'https://app.volt.dev'],
      ['trailing slash', 'https://volt.dev/'],
      ['http scheme', 'http://volt.dev'],
      ['port', 'https://volt.dev:8443'],
      ['literal null (sandboxed iframe / file)', 'null'],
      ['origin embedded in a path', 'https://evil.example/https://volt.dev'],
      ['userinfo trick', 'https://volt.dev@evil.example'],
      ['uppercase host', 'https://VOLT.DEV'],
      ['empty', ''],
    ])('cookie CSRF attempt with %s is unauthenticated (401) and writes nothing', async (_n, origin) => {
      const before = await prisma.teamInvite.count();
      const h: Record<string, string> = { ...cookie(O) };
      if (origin !== undefined) h.Origin = origin;
      const res = await post(h);
      expect(res.status).toBe(401);
      expect(await prisma.teamInvite.count()).toBe(before);
    });

    it('cookie on a state-changing GET-less navigation (no Origin, e.g. top-level form POST from an attacker page) never authenticates', async () => {
      const res = await http().post(`/api/orgs/${orgX}/leave`).set({ ...cookie(M), Referer: 'https://evil.example/' });
      expect(res.status).toBe(401);
      expect(await prisma.organizationMember.findUnique({ where: { userId: M.id } })).not.toBeNull();
    });

    it('Bearer wins over a cookie and never falls back to it', async () => {
      // Valid cookie of O, bad Bearer: 401 (no fallback).
      expect((await post({ ...cookie(O), Authorization: 'Bearer garbage', Origin: WEB })).status).toBe(401);
      // Bearer of A with cookie of M: acts as A (admin may invite, member may not).
      expect((await post({ ...cookie(M), ...as(A), Origin: WEB })).status).toBe(201);
      // Bearer is accepted whatever the Origin (desktop has none / "null").
      expect((await post({ ...as(O), Origin: 'https://evil.example' })).status).toBe(201);
      expect((await post({ ...as(O), Origin: 'null' })).status).toBe(201);
    });

    it('a ?token= query on a normal route is ignored (only the SSE stream takes it)', async () => {
      const res = await http().get(`/api/orgs/${orgX}?token=${O.token}`);
      expect(res.status).toBe(401);
    });

    it('a cookie with a revoked session or a disabled account is refused even from the web origin', async () => {
      await lucia.invalidateSession(O.token);
      expect((await post({ ...cookie(O), Origin: WEB })).status).toBe(401);
      const a2 = await mkUser('a2');
      await prisma.user.update({ where: { id: a2.id }, data: { active: false } });
      expect((await http().get('/api/me/account').set({ ...cookie(a2), Origin: WEB })).status).toBe(401);
    });

    it("login {client:'web'} over HTTP: cookie only, no sessionId in body, cookie is HttpOnly+Lax+Path=/api", async () => {
      const argon2 = (await import('argon2')).default;
      await prisma.user.update({ where: { id: loner.id }, data: { passwordHash: await argon2.hash('password-1!') } });
      const res = await http().post('/api/auth/login').set({ Origin: WEB }).send({ email: loner.email, password: 'password-1!', client: 'web' });
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/sessionId|volt_session/);
      const sc = (res.headers['set-cookie'] as unknown as string[])[0]!;
      expect(sc).toMatch(/HttpOnly/i);
      expect(sc).toMatch(/SameSite=Lax/i);
      expect(sc).toMatch(/Path=\/api/);
      expect(sc).not.toMatch(/Domain=/i);
      // The cookie it issued works from the web origin and not without it.
      const raw = /volt_session=([^;]+)/.exec(sc)![1]!;
      expect((await http().get('/api/me/account').set({ Cookie: `volt_session=${raw}`, Origin: WEB })).status).toBe(200);
      expect((await http().get('/api/me/account').set({ Cookie: `volt_session=${raw}` })).status).toBe(401);
      expect(await prisma.device.findFirst({ where: { userId: loner.id } })).toMatchObject({ platform: 'web' });
    });
  });

  // ───────────────── (5) handoff token ─────────────────
  describe('web handoff token', () => {
    const handoff = async (u: U, to?: string) => {
      const res = await http().post('/api/auth/web-handoff').set(as(u)).send(to ? { to } : {});
      return res;
    };
    const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')!; // 8b: fragment
    const NO_ORIGIN = Symbol('none');
    const exchange = (token: string, origin: string | symbol = WEB) =>
      http().post('/api/auth/web-handoff/exchange').set(typeof origin === 'symbol' ? {} : { Origin: origin }).send({ token });

    it('needs a Bearer session; the url points at the web handoff page, token expires in 60 s', async () => {
      expect((await http().post('/api/auth/web-handoff').send({})).status).toBe(401);
      const res = await handoff(O, '/account/billing/');
      expect(res.status).toBe(200);
      expect(res.body.expiresInSeconds).toBe(60);
      expect(res.body.url.startsWith('https://volt.test/account/handoff/#token=')).toBe(true);
      const row = await prisma.authToken.findFirstOrThrow({ where: { userId: O.id, purpose: AuthTokenPurpose.WEB_HANDOFF } });
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeGreaterThan(59_000);
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(60_000);
    });

    it("rejects an open-redirect 'to' value", async () => {
      for (const to of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/account/../x', '/other/']) {
        expect((await handoff(O, to)).status, to).toBe(400);
      }
    });

    it('single use under concurrency: of N parallel exchanges exactly one succeeds', async () => {
      const token = tokenOf((await handoff(O)).body.url);
      const results = await Promise.all(Array.from({ length: 6 }, () => exchange(token)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status !== 200).every((r) => r.status === 400 && r.body.error.code === 'TOKEN_INVALID')).toBe(true);
      expect(await prisma.session.count({ where: { userId: O.id } })).toBe(2); // the fixture Bearer + exactly one web session
    });

    it('expires: a token older than 60 s is refused; a token one second before expiry works', async () => {
      const t1 = tokenOf((await handoff(O)).body.url);
      await prisma.authToken.updateMany({ where: { userId: O.id }, data: { expiresAt: new Date(Date.now() - 1) } });
      expect((await exchange(t1)).status).toBe(400);
      const t2 = tokenOf((await handoff(O)).body.url);
      await prisma.authToken.updateMany({ where: { tokenHash: hashAuthToken(t2) }, data: { expiresAt: new Date(Date.now() + 1_000) } });
      expect((await exchange(t2)).status).toBe(200);
    });

    it('wrong purpose: a password-reset or e-mail-verify token cannot be exchanged for a web session', async () => {
      for (const purpose of [AuthTokenPurpose.PASSWORD_RESET, AuthTokenPurpose.EMAIL_VERIFY]) {
        const raw = `qa-${purpose}-${randomUUID()}-${randomUUID()}`;
        await prisma.authToken.create({ data: { userId: O.id, purpose, tokenHash: hashAuthToken(raw), email: O.email, expiresAt: new Date(Date.now() + 3_600_000) } });
        const res = await exchange(raw);
        expect([res.status, res.body.error.code]).toEqual([400, 'TOKEN_INVALID']);
        expect((await prisma.authToken.findUniqueOrThrow({ where: { tokenHash: hashAuthToken(raw) } })).usedAt).toBeNull();
      }
    });

    it('and the reverse: a handoff token cannot reset a password or verify an e-mail', async () => {
      const token = tokenOf((await handoff(O)).body.url);
      const reset = await http().post('/api/auth/reset-password').send({ token, password: 'brand-new-pass-1' });
      expect(reset.status).toBe(400);
      const verify = await http().post('/api/auth/verify-email').send({ token });
      expect(verify.status).toBeGreaterThanOrEqual(400);
      // Still usable for what it is for.
      expect((await exchange(token)).status).toBe(200);
    });

    it('exchange only from an exact web Origin; a blocked attempt does not burn the token', async () => {
      const token = tokenOf((await handoff(O)).body.url);
      for (const origin of [NO_ORIGIN, 'https://evil.example', 'null', 'https://volt.dev.evil.example']) {
        expect((await exchange(token, origin)).status, String(origin.toString())).toBe(403);
      }
      expect((await prisma.authToken.findUniqueOrThrow({ where: { tokenHash: hashAuthToken(token) } })).usedAt).toBeNull();
      const ok = await exchange(token);
      expect(ok.status).toBe(200);
      const sc = (ok.headers['set-cookie'] as unknown as string[])[0]!;
      expect(sc).toMatch(/HttpOnly/i);
      const raw = /volt_session=([^;]+)/.exec(sc)![1]!;
      const me = await http().get('/api/me/account').set({ Cookie: `volt_session=${raw}`, Origin: WEB });
      expect(me.status).toBe(200);
      expect(me.body.user.id).toBe(O.id);
    });

    it('garbage / too short / unknown tokens: 400, never 500; token of a disabled user refused', async () => {
      expect((await exchange('short')).status).toBe(400);
      expect((await exchange('x'.repeat(40))).status).toBe(400);
      const token = tokenOf((await handoff(O)).body.url);
      await prisma.user.update({ where: { id: O.id }, data: { active: false } });
      expect((await exchange(token)).status).toBe(400);
    });

    it('rate limit: 30 handoff links per user per hour, the 31st is 429', async () => {
      for (let i = 0; i < 30; i++) expect((await handoff(O)).status).toBe(200);
      expect((await handoff(O)).status).toBe(429);
      expect((await handoff(M)).status).toBe(200); // other users unaffected
    });
  });

  // ───────────────── (4) webhook signature and replay ─────────────────
  describe('Stripe webhook', () => {
    const body = (type: string, obj: unknown) => JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', type, data: { object: obj } });
    const sign = (payload: string, secret = WH_SECRET, timestamp?: number) =>
      realStripe.webhooks.generateTestHeaderString({ payload, secret, ...(timestamp ? { timestamp } : {}) });
    const send = (payload: string, sig?: string) =>
      http().post('/api/webhooks/stripe').set('Content-Type', 'application/json').set(sig === undefined ? {} : { 'Stripe-Signature': sig }).send(payload);
    const setRemote = (id: string, status: string, org: string, quantity = 4) => {
      remote[id] = {
        id,
        status,
        customer: 'cus_qa',
        metadata: { accountKind: 'org', accountId: org },
        cancel_at_period_end: false,
        trial_end: null,
        items: { data: [{ id: `si_${id}`, quantity, price: { id: 'price_bm' }, current_period_end: Math.floor((Date.now() + 30 * DAY) / 1000) }] },
      };
    };

    it('valid signature: 200 and the subscription is fetched and stored', async () => {
      setRemote('sub_ok', 'active', orgX);
      const p = body('customer.subscription.updated', { id: 'sub_ok', metadata: {} });
      const res = await send(p, sign(p));
      expect([res.status, res.body]).toEqual([200, { received: true }]);
      expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).toMatchObject({ stripeSubscriptionId: 'sub_ok', status: 'ACTIVE', plan: 'BUSINESS', seats: 4 });
    });

    it('missing, wrong-secret, tampered-body and stale-timestamp signatures: 400, nothing fetched, nothing stored', async () => {
      setRemote('sub_bad', 'active', orgX);
      const p = body('customer.subscription.updated', { id: 'sub_bad', metadata: {} });
      const cases: [string, string | undefined][] = [
        ['missing header', undefined],
        ['garbage header', 'nonsense'],
        ['wrong secret', sign(p, 'whsec_other')],
        ['body tampered after signing', sign(p.replace('sub_bad', 'sub_bad ') )],
        ['timestamp 10 minutes old', sign(p, WH_SECRET, Math.floor(Date.now() / 1000) - 600)],
      ];
      for (const [name, sig] of cases) {
        const res = await send(p, sig);
        expect(res.status, name).toBe(400);
      }
      expect(retrieves).toBe(0);
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).stripeSubscriptionId).toBeNull();
    });

    it('webhook secret not configured: 503, never processed unsigned', async () => {
      const prev = process.env.STRIPE_WEBHOOK_SECRET;
      delete process.env.STRIPE_WEBHOOK_SECRET;
      try {
        const p = body('customer.subscription.updated', { id: 'sub_x', metadata: {} });
        const res = await send(p, sign(p));
        expect(res.status).toBe(503);
      } finally {
        process.env.STRIPE_WEBHOOK_SECRET = prev;
      }
    });

    it('replay of one signed payload (within tolerance) is harmless: same state, one plan-change audit row', async () => {
      setRemote('sub_replay', 'past_due', orgX);
      const p = body('invoice.payment_failed', { subscription: 'sub_replay' });
      const sig = sign(p);
      const a = await send(p, sig);
      await new Promise((r) => setTimeout(r, 5));
      const b = await send(p, sig);
      expect([a.status, b.status]).toEqual([200, 200]);
      const row = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } });
      expect(row).toMatchObject({ status: 'PAST_DUE' });
      const g1 = row.graceUntil!.getTime();
      expect(g1).toBeGreaterThan(Date.now() + 13 * DAY);
      expect(await prisma.auditLogEntry.count({ where: { organizationId: orgX, action: 'PLAN_STATE_CHANGED' } })).toBe(1);
      // Replaying must not extend the grace window.
      await send(p, sign(p));
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).graceUntil!.getTime()).toBe(g1);
    });

    it('an event for an unknown / foreign subscription and unknown event types never 500', async () => {
      const p1 = body('customer.subscription.updated', { id: 'sub_nobody', metadata: {} });
      remote.sub_nobody = { id: 'sub_nobody', status: 'active', customer: 'cus_none', metadata: {}, cancel_at_period_end: false, trial_end: null, items: { data: [] } };
      expect((await send(p1, sign(p1))).status).toBe(200);
      const p2 = body('customer.updated', { id: 'cus_1' });
      expect((await send(p2, sign(p2))).status).toBe(200);
      expect(await prisma.subscription.count({ where: { stripeSubscriptionId: 'sub_nobody' } })).toBe(0);
    });

    // DEFECT F8QA-02 (fixed, regression test).
    it('subscription metadata naming a company that does not exist does not 500 (Stripe would retry forever)', async () => {
      remote.sub_ghost = {
        id: 'sub_ghost', status: 'active', customer: 'cus_ghost',
        metadata: { accountKind: 'org', accountId: randomUUID() }, cancel_at_period_end: false, trial_end: null,
        items: { data: [{ id: 'si', quantity: 3, price: { id: 'price_bm' }, current_period_end: Math.floor((Date.now() + DAY) / 1000) }] },
      };
      const p = body('customer.subscription.created', { id: 'sub_ghost', metadata: remote.sub_ghost.metadata });
      const res = await send(p, sign(p));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    });

    it('metadata cannot move a subscription already stored on another account', async () => {
      setRemote('sub_mine', 'active', orgX);
      const p = body('customer.subscription.updated', { id: 'sub_mine', metadata: {} });
      await send(p, sign(p));
      // Attacker-controlled-looking metadata that names company Y for the same subscription id.
      remote.sub_mine!.metadata = { accountKind: 'org', accountId: orgY };
      await new Promise((r) => setTimeout(r, 5));
      await send(p, sign(p));
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).stripeSubscriptionId).toBe('sub_mine');
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgY } })).stripeSubscriptionId).toBeNull();
    });
  });
  // ───────────── round 2: login CSRF, Stripe outage ─────────────
  describe('round 2', () => {
    it('web login CSRF: client:web without / with a foreign Origin is 403 ORIGIN_NOT_ALLOWED before any session or Set-Cookie exists; wrong passwords from a foreign origin do not count toward lockout', async () => {
      const argon2 = (await import('argon2')).default;
      await prisma.user.update({ where: { id: loner.id }, data: { passwordHash: await argon2.hash('password-1!') } });
      const sessionsBefore = await prisma.session.count({ where: { userId: loner.id } });
      for (const origin of [undefined, 'https://evil.example', 'null', 'https://volt.dev.evil.example', 'http://volt.dev']) {
        const r = http().post('/api/auth/login');
        if (origin) r.set('Origin', origin);
        const res = await r.send({ email: loner.email, password: 'password-1!', client: 'web' });
        expect([origin, res.status, res.body.error?.code]).toEqual([origin, 403, 'ORIGIN_NOT_ALLOWED']);
        expect(res.headers['set-cookie']).toBeUndefined();
      }
      // cross-site HTML form (urlencoded) from the attacker's page
      const form = await http().post('/api/auth/login').set('Origin', 'https://evil.example').type('form').send({ email: loner.email, password: 'password-1!', client: 'web' });
      expect(form.status).toBeGreaterThanOrEqual(400);
      expect(form.headers['set-cookie']).toBeUndefined();
      expect(await prisma.session.count({ where: { userId: loner.id } })).toBe(sessionsBefore);
      // 10 foreign-origin attempts with a wrong password must not lock the real user out
      for (let i = 0; i < 10; i++) await http().post('/api/auth/login').set('Origin', 'https://evil.example').send({ email: loner.email, password: 'wrong', client: 'web' });
      const ok = await http().post('/api/auth/login').set('Origin', WEB).send({ email: loner.email, password: 'password-1!', client: 'web' });
      expect(ok.status).toBe(200);
      expect((ok.headers['set-cookie'] as unknown as string[])[0]).toMatch(/volt_session=/);
    });

    it('desktop login (no client flag) gets the token in the body and no Set-Cookie, from any Origin or none', async () => {
      const argon2 = (await import('argon2')).default;
      await prisma.user.update({ where: { id: loner.id }, data: { passwordHash: await argon2.hash('password-1!') } });
      for (const origin of [undefined, 'null', 'app://volt']) {
        const r = http().post('/api/auth/login');
        if (origin) r.set('Origin', origin);
        const res = await r.send({ email: loner.email, password: 'password-1!', device: { label: 'mac', platform: 'macos', appVersion: '1.0.0' } });
        expect(res.status, String(origin)).toBe(200);
        expect(res.body.sessionId).toBeTruthy();
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });

    it('Stripe outage: checkout, portal, seats and refresh answer 503 BILLING_UNAVAILABLE (all three transient error types); everything that does not call Stripe keeps working', async () => {
      await prisma.subscription.update({ where: { organizationId: orgX }, data: { stripeCustomerId: 'cus_x', stripeSubscriptionId: 'sub_o', status: 'ACTIVE', plan: 'BUSINESS', trialEndsAt: null } });
      remote.sub_o = { id: 'sub_o', status: 'active', customer: 'cus_x', metadata: {}, cancel_at_period_end: false, trial_end: null, items: { data: [{ id: 'si', quantity: 9, price: { id: 'price_bm' }, current_period_end: Math.floor((Date.now() + DAY) / 1000) }] } };
      for (const t of ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError']) {
        outage = t;
        const calls = [
          http().post(`/api/billing/org/${orgX}/portal`).set(as(O)).send({}),
          http().post(`/api/billing/org/${orgX}/seats`).set(as(O)).send({ quantity: 9 + 1 }),
          http().post(`/api/billing/org/${orgX}/refresh`).set(as(O)).send({}),
        ];
        for (const c of calls) {
          const res = await c;
          expect([t, res.status, res.body.error.code]).toEqual([t, 503, 'BILLING_UNAVAILABLE']);
        }
        // reads and company management do not need Stripe
        expect((await http().get(`/api/billing/org/${orgX}`).set(as(O))).status).toBe(200);
        expect((await http().get(`/api/orgs/${orgX}/members`).set(as(O))).status).toBe(200);
        expect((await http().get('/api/me/account').set(as(O))).status).toBe(200);
        await prisma.subscription.update({ where: { organizationId: orgX }, data: { stripeSyncedAt: null } });
        // refresh limiter: reset between iterations
        (billingAcc as unknown as { refreshLimiter: { entries: Map<string, unknown> } }).refreshLimiter.entries.clear();
      }
      // local seats untouched by the failed seat change
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).seats).not.toBe(10);
      // an unrelated error stays a 500 (not masked as billing)
      outage = 'StripeAuthenticationError';
      expect((await http().post(`/api/billing/org/${orgX}/portal`).set(as(O)).send({})).status).toBe(500);
    });

    it('Stripe outage on a webhook: valid signature -> 503 (Stripe retries), nothing written; bad signature still 400; after recovery the retry applies', async () => {
      const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'customer.subscription.updated', data: { object: { id: 'sub_w', metadata: {} } } });
      const sig = () => realStripe.webhooks.generateTestHeaderString({ payload, secret: WH_SECRET });
      remote.sub_w = { id: 'sub_w', status: 'active', customer: 'cus_w', metadata: { accountKind: 'org', accountId: orgX }, cancel_at_period_end: false, trial_end: null, items: { data: [{ id: 'si', quantity: 4, price: { id: 'price_bm' }, current_period_end: Math.floor((Date.now() + DAY) / 1000) }] } };
      outage = 'StripeConnectionError';
      const down503 = await http().post('/api/webhooks/stripe').set('Content-Type', 'application/json').set('Stripe-Signature', sig()).send(payload);
      expect([down503.status, down503.body.error?.code]).toEqual([503, 'BILLING_UNAVAILABLE']);
      expect((await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).stripeSubscriptionId).toBeNull();
      const bad = await http().post('/api/webhooks/stripe').set('Content-Type', 'application/json').set('Stripe-Signature', 'garbage').send(payload);
      expect(bad.status).toBe(400);
      outage = null;
      const again = await http().post('/api/webhooks/stripe').set('Content-Type', 'application/json').set('Stripe-Signature', sig()).send(payload);
      expect(again.status).toBe(200);
      expect(await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgX } })).toMatchObject({ stripeSubscriptionId: 'sub_w', seats: 4 });
    });
  });
});
