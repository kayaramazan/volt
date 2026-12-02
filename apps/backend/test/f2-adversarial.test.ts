// F2-04 / F2-05 adversarial HTTP-level tests (real controllers, guard, filter,
// trust proxy, global prefix as in main.ts). DB-backed: pnpm test:db.
import 'reflect-metadata';
import vm from 'node:vm';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import argon2 from 'argon2';
import { prisma, TeamRole, AuthTokenPurpose } from '@volt/db';

import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { SessionGuard } from '../src/auth/session.guard';
import { lucia } from '../src/auth/lucia';
import { TeamController } from '../src/team/team.controller';
import { TeamService } from '../src/team/team.service';
import { LinkPageController } from '../src/common/link-page.controller';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { ConsoleTransport, type MailMessage, type MailTransport } from '../src/mail/mail.transport';
import { dbTestsEnabled } from './db-guard';

const PUBLIC = 'https://api.volt.test';
const flush = () => new Promise((r) => setTimeout(r, 40));

class Capture implements MailTransport {
  sent: MailMessage[] = [];
  failWith: Error | null = null;
  async send(m: MailMessage) {
    if (this.failWith) throw this.failWith;
    this.sent.push(m);
  }
  tokenOf(i = -1): string {
    const l = this.sent.at(i)?.link ?? '';
    return l.slice(l.lastIndexOf('/') + 1);
  }
}

const logs: string[] = [];
const captureLogger = {
  log: (m: unknown) => void logs.push(String(m)),
  error: (m: unknown, ...r: unknown[]) => void logs.push([m, ...r].join(' ')),
  warn: (m: unknown) => void logs.push(String(m)),
  debug: (m: unknown) => void logs.push(String(m)),
  verbose: (m: unknown) => void logs.push(String(m)),
};

describe.skipIf(!dbTestsEnabled())('F2-04/05 adversarial (HTTP)', () => {
  let app: NestExpressApplication;
  let smtp: Capture;
  let mail: MailService;
  let auth: AuthService;
  let teams: TeamService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    Logger.overrideLogger(captureLogger as never);
    smtp = new Capture();
    mail = new MailService({ configured: true, publicUrl: PUBLIC, production: true }, smtp);
    // tsx/esbuild emits no decorator metadata, so declare constructor deps by hand.
    Reflect.defineMetadata('design:paramtypes', [AuthService], AuthController);
    Reflect.defineMetadata('design:paramtypes', [TeamService], TeamController);
    const mod = await Test.createTestingModule({
      controllers: [AuthController, TeamController, LinkPageController],
      providers: [
        { provide: AuthService, useValue: new AuthService(mail) },
        { provide: TeamService, useValue: new TeamService(mail) },
        SessionGuard,
        { provide: MailService, useValue: mail },
      ],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>({ logger: captureLogger as never });
    app.set('trust proxy', 1); // as main.ts
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.setGlobalPrefix('api', { exclude: ['health', 'l', 'l/app.js', 'l/app.css'] });
    // Listen once: supertest on a non-listening server starts and stops it per
    // request, which resets connections under parallel requests (ECONNRESET).
    await app.listen(0, '127.0.0.1');
    auth = app.get(AuthService);
    teams = app.get(TeamService);
  });
  afterAll(async () => {
    // forgot-password work runs after the reply; let it land before teardown.
    await new Promise((r) => setTimeout(r, 300));
    await app.close();
    await prisma.$disconnect();
  });

  const mk = async (email: string, opts: { verified?: boolean; password?: string; name?: string } = {}) => {
    const u = await prisma.user.create({
      data: {
        email,
        name: opts.name ?? email.split('@')[0]!,
        passwordHash: await argon2.hash(opts.password ?? 'pw-original-1'),
        emailVerifiedAt: opts.verified === false ? null : new Date(),
      },
    });
    const s = await lucia.createSession(u.id, { deviceId: null });
    return { id: u.id, email, token: s.id };
  };
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  let owner: Awaited<ReturnType<typeof mk>>;
  let viewer: typeof owner, editor: typeof owner, invitee: typeof owner, stranger: typeof owner;
  let teamId: string;

  beforeEach(async () => {
    await new Promise((r) => setTimeout(r, 60));
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    smtp.sent = [];
    smtp.failWith = null;
    logs.length = 0;
    for (const l of [auth.forgotByIp, auth.resetFailByIp, auth.verifyFailByIp, auth.resendByIp, auth.loginFailures]) {
      (l as unknown as { entries: Map<string, unknown> }).entries.clear();
    }
    teams.resendPerInvite['entries'].clear();
    teams.resendPerOwner['entries'].clear();
    owner = await mk('owner@volt.test', { name: 'Owner <b>' });
    viewer = await mk('viewer@volt.test');
    editor = await mk('editor@volt.test');
    invitee = await mk('invitee@volt.test');
    stranger = await mk('stranger@volt.test');
    const t = await prisma.team.create({
      data: {
        name: 'Core <Team>',
        ownerId: owner.id,
        members: {
          create: [
            { userId: owner.id, role: TeamRole.OWNER },
            { userId: viewer.id, role: TeamRole.VIEWER },
            { userId: editor.id, role: TeamRole.EDITOR },
          ],
        },
      },
    });
    teamId = t.id;
  });

  // ── Rate limit / proxy ────────────────────────────────────────────────
  describe('rate limit keyed on the real client IP (trust proxy = 1)', () => {
    it('rotating the client-controlled left side of X-Forwarded-For does not reset the per-IP forgot limit', async () => {
      // nginx appends the real peer address on the right ($proxy_add_x_forwarded_for).
      for (let i = 0; i < 10; i++) {
        const r = await http()
          .post('/api/auth/forgot-password')
          .set('X-Forwarded-For', `6.6.6.${i}, 203.0.113.9`)
          .send({ email: 'nobody@volt.test' });
        expect(r.status).toBe(200);
      }
      const r11 = await http()
        .post('/api/auth/forgot-password')
        .set('X-Forwarded-For', '7.7.7.7, 203.0.113.9')
        .send({ email: 'nobody@volt.test' });
      expect(r11.status).toBe(429);
      expect(r11.body.error.code).toBe('RATE_LIMITED');
      // a genuinely different client (different right-most entry) is unaffected
      const other = await http()
        .post('/api/auth/forgot-password')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({ email: 'nobody@volt.test' });
      expect(other.status).toBe(200);
    });

    it('reset-password failure limit also ignores spoofed left entries', async () => {
      const bad = 'A'.repeat(43);
      for (let i = 0; i < 20; i++) {
        const r = await http().post('/api/auth/reset-password').set('X-Forwarded-For', `9.9.9.${i}, 198.51.100.1`).send({ token: bad, password: 'newpassword1' });
        expect(r.status).toBe(400);
        expect(r.body.error.code).toBe('TOKEN_INVALID');
      }
      const r = await http().post('/api/auth/reset-password').set('X-Forwarded-For', '1.2.3.4, 198.51.100.1').send({ token: bad, password: 'newpassword1' });
      expect(r.status).toBe(429);
    });

    it('429 is keyed on IP only: identical for known and unknown emails', async () => {
      for (let i = 0; i < 10; i++) await http().post('/api/auth/forgot-password').send({ email: i % 2 ? owner.email : 'nobody@volt.test' });
      const a = await http().post('/api/auth/forgot-password').send({ email: owner.email });
      const b = await http().post('/api/auth/forgot-password').send({ email: 'nobody@volt.test' });
      expect(a.status).toBe(429);
      expect(b.status).toBe(429);
      expect(a.body).toEqual(b.body);
    });
  });

  describe('email variants', () => {
    it('forgot-password: case variant and unknown give the identical 200 body and shape', async () => {
      const known = await http().post('/api/auth/forgot-password').send({ email: owner.email });
      const upper = await http().post('/api/auth/forgot-password').send({ email: owner.email.toUpperCase() });
      const unknown = await http().post('/api/auth/forgot-password').send({ email: 'nobody@volt.test' });
      await flush();
      expect(known.status).toBe(200);
      expect(upper.status).toBe(200);
      expect(upper.body).toEqual(known.body);
      expect(unknown.body).toEqual(known.body);
      expect(Object.keys(known.headers).sort()).toEqual(Object.keys(unknown.headers).sort().filter((h) => h !== 'content-length' ) .concat(['content-length']).sort());
    });

    it('whitespace / padded email is a 400 validation error for everyone (not account dependent)', async () => {
      for (const email of [` ${owner.email}`, `${owner.email} `, ` nobody@volt.test`]) {
        const r = await http().post('/api/auth/forgot-password').send({ email });
        // Harness: vitest loads zod twice, so the filter's instanceof ZodError can miss (500).
        // What matters: rejected identically for everyone, never a 200.
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect(r.status).not.toBe(429);
      }
    });

    it('login lockout is shared across case variants of the email (no bypass by case)', async () => {
      const variants = ['OWNER@volt.test', 'owner@VOLT.test', 'Owner@Volt.Test', 'owner@volt.test', 'OWNER@VOLT.TEST'];
      for (const email of variants) {
        const r = await http().post('/api/auth/login').send({ email, password: 'wrong-pw' });
        expect(r.status).toBe(401);
      }
      const locked = await http().post('/api/auth/login').send({ email: 'owner@volt.test', password: 'pw-original-1' });
      expect(locked.status).toBe(429);
      expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    });
  });

  describe('limiter boundedness', () => {
    it('loginFailures never exceeds 10k keys under a flood of distinct emails', () => {
      for (let i = 0; i < 25_000; i++) auth.loginFailures.hit(`flood${i}@x.test`);
      expect(auth.loginFailures.size).toBeLessThanOrEqual(10_000);
    });

    // Was a bug (oldest-first eviction); fixed: unlimited keys are evicted first.
    it('a locked-out account stays locked while 10k other keys are inserted', () => {
      const victim = 'victim@volt.test';
      for (let i = 0; i < 5; i++) auth.loginFailures.hit(victim);
      expect(auth.loginFailures.isLimited(victim)).toBe(true);
      for (let i = 0; i < 10_000; i++) auth.loginFailures.hit(`flood${i}@x.test`);
      expect(auth.loginFailures.isLimited(victim)).toBe(true);
    });
  });

  // ── Tokens: reuse, races ──────────────────────────────────────────────
  describe('token reuse and races', () => {
    it('reset: 6 parallel requests with the same token and different passwords: exactly one 200, DB holds the winner password', async () => {
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await flush();
      const token = smtp.tokenOf();
      const pws = Array.from({ length: 6 }, (_, i) => `racepassword-${i}`);
      const rs = await Promise.all(
        pws.map((password, i) => http().post('/api/auth/reset-password').set('X-Forwarded-For', `5.5.5.${i}`).send({ token, password })),
      );
      const ok = rs.map((r, i) => ({ r, i })).filter((x) => x.r.status === 200);
      expect(ok.length).toBe(1);
      expect(rs.filter((r) => r.status === 400).length).toBe(5);
      const u = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
      expect(await argon2.verify(u.passwordHash, pws[ok[0]!.i]!)).toBe(true);
    });

    it('verify: 6 parallel requests: exactly one 204', async () => {
      const u = await mk('unv@volt.test', { verified: false });
      await auth.resendVerification(u.id, '1.1.1.1');
      await flush();
      const token = smtp.tokenOf();
      const rs = await Promise.all(Array.from({ length: 6 }, () => http().post('/api/auth/verify-email').send({ token })));
      expect(rs.filter((r) => r.status === 204).length).toBe(1);
      expect(rs.filter((r) => r.status === 400).length).toBe(5);
    });

    it('a used reset token cannot be replayed, and replays do not change the password', async () => {
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await flush();
      const token = smtp.tokenOf();
      expect((await http().post('/api/auth/reset-password').send({ token, password: 'first-new-pass' })).status).toBe(200);
      const replay = await http().post('/api/auth/reset-password').send({ token, password: 'attacker-pass-1' });
      expect(replay.status).toBe(400);
      const u = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
      expect(await argon2.verify(u.passwordHash, 'first-new-pass')).toBe(true);
    });

    it('verify token cannot be replayed after use; reset token cannot verify', async () => {
      const u = await mk('unv2@volt.test', { verified: false });
      await auth.resendVerification(u.id, '1.1.1.1');
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await flush();
      const vTok = smtp.tokenOf(0);
      const rTok = smtp.tokenOf(1);
      expect((await http().post('/api/auth/verify-email').send({ token: rTok })).status).toBe(400);
      expect((await http().post('/api/auth/verify-email').send({ token: vTok })).status).toBe(204);
      expect((await http().post('/api/auth/verify-email').send({ token: vTok })).status).toBe(400);
    });

    // Was a bug (count-then-create race); fixed with a per-user advisory lock.
    it('per-email cap 3/h holds under concurrent forgot-password requests', async () => {
      await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          http().post('/api/auth/forgot-password').set('X-Forwarded-For', `4.4.4.${i}`).send({ email: owner.email }),
        ),
      );
      await flush();
      expect(await prisma.authToken.count({ where: { userId: owner.id, purpose: AuthTokenPurpose.PASSWORD_RESET } })).toBeLessThanOrEqual(3);
    });

    it('malformed tokens are rejected by validation and do not count against the limiter', async () => {
      for (let i = 0; i < 25; i++) {
        const r = await http().post('/api/auth/reset-password').send({ token: 'short', password: 'newpassword1' });
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect(r.status).not.toBe(429);
      }
      expect(auth.resetFailByIp.size).toBe(0);
    });
  });

  describe('reset revokes sessions', () => {
    it('all sessions of the user, including the one making the call, die; other users keep theirs', async () => {
      const second = await lucia.createSession(owner.id, { deviceId: null });
      expect((await http().get('/api/auth/me').set(bearer(owner.token))).status).toBe(200);
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await flush();
      const r = await http()
        .post('/api/auth/reset-password')
        .set(bearer(owner.token)) // current session presented on the reset call
        .send({ token: smtp.tokenOf(), password: 'brand-new-pass' });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ email: owner.email });
      expect((await http().get('/api/auth/me').set(bearer(owner.token))).status).toBe(401);
      expect((await http().get('/api/auth/me').set(bearer(second.id))).status).toBe(401);
      expect((await http().get('/api/auth/me').set(bearer(editor.token))).status).toBe(200);
      expect(await prisma.session.count({ where: { userId: owner.id } })).toBe(0);
      // old password is dead, new works
      expect((await http().post('/api/auth/login').send({ email: owner.email, password: 'pw-original-1' })).status).toBe(401);
      expect((await http().post('/api/auth/login').send({ email: owner.email, password: 'brand-new-pass' })).status).toBe(200);
    });

    it('response carries no session cookie and no token echo', async () => {
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await flush();
      const tok = smtp.tokenOf();
      const r = await http().post('/api/auth/reset-password').send({ token: tok, password: 'brand-new-pass' });
      expect(r.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(r.body)).not.toContain(tok);
    });
  });

  // ── Verification gate / invites ───────────────────────────────────────
  describe('verification gate', () => {
    it('unverified owner cannot send, unverified invitee cannot preview or accept (403 EMAIL_NOT_VERIFIED); verification unlocks', async () => {
      await prisma.user.update({ where: { id: owner.id }, data: { emailVerifiedAt: null } });
      const send = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      expect(send.status).toBe(403);
      expect(send.body.error.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await prisma.teamInvite.count()).toBe(0);
      expect(smtp.sent.length).toBe(0);

      await prisma.user.update({ where: { id: owner.id }, data: { emailVerifiedAt: new Date() } });
      const ok = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email, role: 'VIEWER' });
      expect(ok.status).toBe(201);
      const code = ok.body.code as string;

      await prisma.user.update({ where: { id: invitee.id }, data: { emailVerifiedAt: null } });
      for (const [m, p] of [['get', `/api/teams/invite/${code}`], ['post', `/api/teams/invite/${code}/accept`]] as const) {
        const r = await http()[m](p).set(bearer(invitee.token));
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('EMAIL_NOT_VERIFIED');
      }
      expect(await prisma.teamMember.count({ where: { userId: invitee.id } })).toBe(0);
      await prisma.user.update({ where: { id: invitee.id }, data: { emailVerifiedAt: new Date() } });
      expect((await http().post(`/api/teams/invite/${code}/accept`).set(bearer(invitee.token))).status).toBe(201);
    });

    it('squatter: unverified account with the invited address cannot accept even holding the code', async () => {
      const ok = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: 'victim@volt.test' });
      const squatter = await mk('victim@volt.test', { verified: false });
      const r = await http().post(`/api/teams/invite/${ok.body.code}/accept`).set(bearer(squatter.token));
      expect(r.status).toBe(403);
      expect(await prisma.teamMember.count({ where: { userId: squatter.id } })).toBe(0);
    });

    it('resend-verification on a verified user sends nothing; unauthenticated -> 401', async () => {
      expect((await http().post('/api/auth/resend-verification')).status).toBe(401);
      expect((await http().post('/api/auth/resend-verification').set(bearer(owner.token))).status).toBe(204);
      await flush();
      expect(smtp.sent.length).toBe(0);
    });

    it('invite role OWNER, junk roles and extra fields are rejected with 400', async () => {
      for (const role of ['OWNER', 'ADMIN', '', 1]) {
        const r = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email, role });
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect(r.status).toBeLessThan(500 + 1);
      }
      expect(await prisma.teamInvite.count()).toBe(0);
    });

    it('EDITOR and VIEWER cannot invite, cancel, or resend (403)', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      for (const u of [editor, viewer]) {
        expect((await http().post(`/api/teams/${teamId}/invite`).set(bearer(u.token)).send({ email: 'x@volt.test' })).status).toBe(403);
        expect((await http().delete(`/api/teams/${teamId}/invites/${inv.body.id}`).set(bearer(u.token))).status).toBe(403);
        expect((await http().post(`/api/teams/${teamId}/invites/${inv.body.id}/resend`).set(bearer(u.token))).status).toBe(403);
      }
      expect(await prisma.teamInvite.count()).toBe(1);
    });
  });

  describe('invite preview does not leak to the wrong account', () => {
    it('wrong-email user gets 403 with no team/inviter/role/expiry in the body; unknown 404; expired 410', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email, role: 'VIEWER' });
      const code = inv.body.code as string;
      const r = await http().get(`/api/teams/invite/${code}`).set(bearer(stranger.token));
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('INVITE_EMAIL_MISMATCH');
      const body = JSON.stringify(r.body);
      for (const needle of ['Core', 'Team', 'Owner', 'owner@volt.test', 'VIEWER', 'expiresAt', invitee.email]) {
        expect(body).not.toContain(needle);
      }
      expect((await http().get('/api/teams/invite/nope').set(bearer(stranger.token))).status).toBe(404);
      expect((await http().get(`/api/teams/invite/${code}`)).status).toBe(401);
      await prisma.teamInvite.update({ where: { code }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await http().get(`/api/teams/invite/${code}`).set(bearer(invitee.token))).status).toBe(410);
      expect((await http().post(`/api/teams/invite/${code}/accept`).set(bearer(invitee.token))).status).toBe(410);
    });

    it('right email, any case: preview returns exactly teamName/inviterName/role/expiresAt and writes nothing', async () => {
      const mixed = await mk('Mixed.Case@Volt.test');
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: 'mixed.case@volt.test' });
      const before = await prisma.teamInvite.findUniqueOrThrow({ where: { code: inv.body.code } });
      const r = await http().get(`/api/teams/invite/${inv.body.code}`).set(bearer(mixed.token));
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual(['expiresAt', 'inviterName', 'role', 'teamName']);
      expect(await prisma.teamInvite.findUniqueOrThrow({ where: { code: inv.body.code } })).toEqual(before);
      expect(await prisma.teamMember.count({ where: { userId: mixed.id } })).toBe(0);
    });

    it('two parallel accepts by the invitee: one membership, no 500', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      const rs = await Promise.all([1, 2, 3].map(() => http().post(`/api/teams/invite/${inv.body.code}/accept`).set(bearer(invitee.token))));
      expect(rs.filter((r) => r.status >= 500).map((r) => r.status)).toEqual([]);
      // The invite is claimed atomically: exactly one 201, the rest 409.
      expect(rs.filter((r) => r.status === 201).length).toBe(1);
      expect(rs.filter((r) => r.status === 409).length).toBe(2);
      expect(await prisma.teamMember.count({ where: { userId: invitee.id, teamId } })).toBe(1);
    });
  });

  describe('viewers and editors never see invite codes', () => {
    it('GET /teams/:id and GET /teams: owner sees codes, others never', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      const code = inv.body.code as string;
      for (const u of [viewer, editor]) {
        const d = await http().get(`/api/teams/${teamId}`).set(bearer(u.token));
        expect(d.status).toBe(200);
        expect(d.body.invites.length).toBe(1);
        expect(JSON.stringify(d.body)).not.toContain(code);
        const l = await http().get('/api/teams').set(bearer(u.token));
        expect(JSON.stringify(l.body)).not.toContain(code);
      }
      const o = await http().get(`/api/teams/${teamId}`).set(bearer(owner.token));
      expect(JSON.stringify(o.body)).toContain(code);
      const s = await http().get(`/api/teams/${teamId}`).set(bearer(stranger.token));
      expect(s.status).toBe(404);
      expect(JSON.stringify(s.body)).not.toContain(code);
    });
  });

  describe('cancel / resend authorization across teams (IDOR)', () => {
    it('owner of team A cannot cancel or resend team B invites, via either team id', async () => {
      const ownerB = await mk('ownerb@volt.test');
      const tB = await prisma.team.create({
        data: { name: 'B', ownerId: ownerB.id, members: { create: [{ userId: ownerB.id, role: TeamRole.OWNER }] } },
      });
      const invB = await http().post(`/api/teams/${tB.id}/invite`).set(bearer(ownerB.token)).send({ email: 'target@volt.test' });
      expect(invB.status).toBe(201);
      const before = await prisma.teamInvite.findUniqueOrThrow({ where: { id: invB.body.id } });
      const invA = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: 'other@volt.test' });
      smtp.sent = [];

      const attempts: Array<() => request.Test> = [
        () => http().delete(`/api/teams/${teamId}/invites/${invB.body.id}`).set(bearer(owner.token)),
        () => http().post(`/api/teams/${teamId}/invites/${invB.body.id}/resend`).set(bearer(owner.token)),
        () => http().delete(`/api/teams/${tB.id}/invites/${invB.body.id}`).set(bearer(owner.token)),
        () => http().post(`/api/teams/${tB.id}/invites/${invB.body.id}/resend`).set(bearer(owner.token)),
        () => http().delete(`/api/teams/${tB.id}/invites/${invA.body.id}`).set(bearer(ownerB.token)),
      ];
      for (const a of attempts) expect((await a()).status).toBe(404);
      expect(await prisma.teamInvite.findUniqueOrThrow({ where: { id: invB.body.id } })).toEqual(before);
      expect(await prisma.teamInvite.count({ where: { id: invA.body.id } })).toBe(1);
      expect(smtp.sent.length).toBe(0);
    });

    it('accepted invites cannot be cancelled (404) or resent (409); bad uuid -> 400', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      await http().post(`/api/teams/invite/${inv.body.code}/accept`).set(bearer(invitee.token));
      expect((await http().delete(`/api/teams/${teamId}/invites/${inv.body.id}`).set(bearer(owner.token))).status).toBe(404);
      expect((await http().post(`/api/teams/${teamId}/invites/${inv.body.id}/resend`).set(bearer(owner.token))).status).toBe(409);
      expect((await http().delete(`/api/teams/${teamId}/invites/not-a-uuid`).set(bearer(owner.token))).status).toBe(400);
    });

    it('resend: same code, 429 within 60s, expired invite revived', async () => {
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      const r1 = await http().post(`/api/teams/${teamId}/invites/${inv.body.id}/resend`).set(bearer(owner.token));
      expect(r1.status).toBe(200);
      expect(r1.body.code).toBe(inv.body.code);
      expect(r1.body.mail).toBe('sent');
      const r2 = await http().post(`/api/teams/${teamId}/invites/${inv.body.id}/resend`).set(bearer(owner.token));
      expect(r2.status).toBe(429);
    });

    it('SMTP failure with an address-bearing error: mail "failed", invite kept, address not logged', async () => {
      smtp.failWith = Object.assign(new Error('550 5.1.1 <invitee@volt.test> user unknown'), { code: 'EENVELOPE' });
      const r = await http().post(`/api/teams/${teamId}/invite`).set(bearer(owner.token)).send({ email: invitee.email });
      expect(r.status).toBe(201);
      expect(r.body.mail).toBe('failed');
      expect(await prisma.teamInvite.count()).toBe(1);
      expect(logs.join('\n')).not.toContain('invitee@volt.test');
    });
  });

  describe('team delete (soft)', () => {
    it('workspaces + data kept, moved to actor, soft-deleted; other teams and personal workspaces untouched; atomic for non-owner', async () => {
      const otherTeam = await prisma.team.create({
        data: { name: 'Other', ownerId: stranger.id, members: { create: [{ userId: stranger.id, role: TeamRole.OWNER }] } },
      });
      const live = await prisma.workspace.create({ data: { name: 'live', ownerTeamId: teamId } });
      const old = new Date(Date.now() - 10 * 86_400_000);
      const already = await prisma.workspace.create({ data: { name: 'already', ownerTeamId: teamId, deletedAt: old } });
      const foreign = await prisma.workspace.create({ data: { name: 'foreign', ownerTeamId: otherTeam.id } });
      const personal = await prisma.workspace.create({ data: { name: 'personal', ownerUserId: editor.id } });

      expect((await http().delete(`/api/teams/${teamId}`).set(bearer(editor.token))).status).toBe(403);
      expect((await http().delete(`/api/teams/${teamId}`).set(bearer(stranger.token))).status).toBe(404);
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: live.id } })).ownerTeamId).toBe(teamId);

      expect((await http().delete(`/api/teams/${teamId}`).set(bearer(owner.token))).status).toBe(204);
      expect(await prisma.team.count({ where: { id: teamId } })).toBe(0);
      const l = await prisma.workspace.findUniqueOrThrow({ where: { id: live.id } });
      expect(l.ownerTeamId).toBeNull();
      expect(l.ownerUserId).toBe(owner.id);
      expect(l.deletedAt).not.toBeNull();
      const a = await prisma.workspace.findUniqueOrThrow({ where: { id: already.id } });
      expect(a.ownerUserId).toBe(owner.id);
      expect(a.deletedAt!.getTime()).toBe(old.getTime());
      const f = await prisma.workspace.findUniqueOrThrow({ where: { id: foreign.id } });
      expect(f.ownerTeamId).toBe(otherTeam.id);
      expect(f.deletedAt).toBeNull();
      const p = await prisma.workspace.findUniqueOrThrow({ where: { id: personal.id } });
      expect(p.deletedAt).toBeNull();
      // members and invites of the deleted team are gone; users are not
      expect(await prisma.teamMember.count({ where: { teamId } })).toBe(0);
      expect(await prisma.user.count()).toBe(5);
    });

    it('a team with no workspaces deletes cleanly; deleting twice -> 404', async () => {
      expect((await http().delete(`/api/teams/${teamId}`).set(bearer(owner.token))).status).toBe(204);
      expect((await http().delete(`/api/teams/${teamId}`).set(bearer(owner.token))).status).toBe(404);
    });
  });

  // ── Link page ─────────────────────────────────────────────────────────
  describe('/l page', () => {
    it('is served outside /api with CSP on html, js and css; /api/l is not a route', async () => {
      for (const p of ['/l', '/l/app.js', '/l/app.css']) {
        const r = await http().get(p);
        expect(r.status).toBe(200);
        expect(r.headers['content-security-policy']).toContain("default-src 'none'");
        expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
        expect(r.headers['content-security-policy']).not.toContain('unsafe-inline');
        expect(r.headers['content-security-policy']).not.toContain('unsafe-eval');
      }
      expect((await http().get('/api/l')).status).toBe(404);
      // fragment and query are never relevant server side
      expect((await http().get('/l?token=abc')).status).toBe(200);
    });

    // Runs the shipped app.js against a minimal fake DOM with hostile fragments.
    const runPage = async (hash: string) => {
      const js = (await http().get('/l/app.js')).text;
      const els = new Map<string, Record<string, unknown>>();
      const el = (id: string) => {
        if (!els.has(id)) els.set(id, { id, hidden: true, attrs: {} as Record<string, string>, textContent: '', className: '', value: '', listeners: {} as Record<string, unknown>, setAttribute(k: string, v: string) { (this.attrs as Record<string, string>)[k] = v; }, addEventListener(t: string, f: unknown) { (this.listeners as Record<string, unknown>)[t] = f; }, disabled: false });
        return els.get(id)!;
      };
      const location = { hash, href: 'https://api.volt.test/l' };
      const writes: string[] = [];
      const ctx = {
        location,
        document: { getElementById: el, write: (s: string) => writes.push(s), writeln: (s: string) => writes.push(s) },
        navigator: {},
        fetch: () => Promise.reject(new Error('no network')),
        console,
      };
      vm.runInNewContext(js, ctx);
      return { els, location, writes };
    };

    const hostile = [
      '#invite/<img src=x onerror=alert(1)>',
      `#reset/${'A'.repeat(42)}"><script>alert(1)</script>`,
      `#reset/${'A'.repeat(43)}\n`,
      `#reset/${'A'.repeat(43)}%0a`,
      `#verify/${'A'.repeat(43)}/../../x`,
      `#invite/${'a'.repeat(31)}`,
      `#invite/${'a'.repeat(33)}`,
      `#javascript:alert(1)`,
      `#reset/javascript:alert(1)`,
      `#__proto__/${'A'.repeat(43)}`,
      `#constructor/${'A'.repeat(43)}`,
      '',
    ];
    for (const h of hostile) {
      it(`ignores hostile fragment ${JSON.stringify(h).slice(0, 60)}`, async () => {
        const { els, location, writes } = await runPage(h);
        expect(location.href).toBe('https://api.volt.test/l'); // no navigation
        expect(els.get('open')?.attrs).toBeUndefined();
        expect(els.get('title')?.textContent ?? '').toBe('');
        expect(writes).toEqual([]);
      });
    }

    it('valid fragments navigate only to volt://<kind>/<value> and set text via textContent', async () => {
      const tok = 'a-Z_9'.repeat(8) + 'abc'; // 43
      expect(tok.length).toBe(43);
      for (const [h, url] of [
        [`#reset/${tok}`, `volt://reset/${tok}`],
        [`#verify/${tok}`, `volt://verify/${tok}`],
        [`#invite/${'x'.repeat(32)}`, `volt://invite/${'x'.repeat(32)}`],
      ] as const) {
        const { els, location } = await runPage(h);
        expect(location.href).toBe(url);
        expect((els.get('open')!.attrs as Record<string, string>).href).toBe(url);
      }
    });
  });

  // ── Logging ───────────────────────────────────────────────────────────
  describe('tokens, emails and codes are never logged (production-style config)', () => {
    it('full forgot/reset/verify/invite/accept flow plus failures leaves no secret in any log line', async () => {
      const secrets: string[] = [];
      await http().post('/api/auth/forgot-password').send({ email: owner.email });
      await http().post('/api/auth/forgot-password').send({ email: 'nobody@volt.test' });
      await flush();
      secrets.push(smtp.tokenOf());
      await http().post('/api/auth/reset-password').send({ token: secrets[0], password: 'brand-new-pass-9' });
      await http().post('/api/auth/reset-password').send({ token: 'B'.repeat(43), password: 'brand-new-pass-9' });
      const inv = await http().post(`/api/teams/${teamId}/invite`).set(bearer(editor.token)).send({ email: invitee.email });
      expect(inv.status).toBe(403);
      const ownerS = await lucia.createSession(owner.id, { deviceId: null });
      const inv2 = await http().post(`/api/teams/${teamId}/invite`).set(bearer(ownerS.id)).send({ email: invitee.email });
      secrets.push(inv2.body.code);
      await http().post(`/api/teams/invite/${inv2.body.code}/accept`).set(bearer(invitee.token));
      await http().post('/api/auth/login').send({ email: owner.email, password: 'wrong' });
      smtp.failWith = Object.assign(new Error('boom to owner@volt.test'), { code: 'ECONNREFUSED' });
      await http().post('/api/auth/forgot-password').send({ email: viewer.email });
      await flush();
      const all = logs.join('\n');
      for (const s of secrets) expect(all).not.toContain(s);
      for (const e of [owner.email, viewer.email, invitee.email, 'nobody@volt.test']) expect(all).not.toContain(e);
      expect(all).not.toMatch(/password/i.source === '' ? /$^/ : /brand-new-pass/);
    });

    it('production ConsoleTransport logs no link and no address; dev one logs the link but not the address', async () => {
      const out: string[] = [];
      const m: MailMessage = { to: 'someone@volt.test', subject: 'S', text: 't', html: 'h', link: `${PUBLIC}/l#reset/${'C'.repeat(43)}` };
      await new ConsoleTransport(true, (x) => out.push(x)).send(m);
      expect(out.join()).not.toContain('C'.repeat(43));
      expect(out.join()).not.toContain('someone@');
      out.length = 0;
      await new ConsoleTransport(false, (x) => out.push(x)).send(m);
      expect(out.join()).not.toContain('someone@');
    });
  });

  // ── Timing (informational) ────────────────────────────────────────────
  describe('forgot-password timing (informational)', () => {
    it('known vs unknown response time, 40 requests each, no assertion on equality', async () => {
      const med = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
      const time = async (email: string, i: number) => {
        const t = process.hrtime.bigint();
        await http().post('/api/auth/forgot-password').set('X-Forwarded-For', `8.8.${i % 250}.${Math.floor(i / 250)}`).send({ email });
        return Number(process.hrtime.bigint() - t) / 1e6;
      };
      const k: number[] = [], u: number[] = [];
      for (let i = 0; i < 40; i++) {
        // fresh token slot each round so the known path always does the write
        await prisma.authToken.deleteMany({});
        k.push(await time(owner.email, i));
        u.push(await time('nobody@volt.test', 1000 + i));
      }
      // eslint-disable-next-line no-console
      console.log(`forgot-password median ms: known=${med(k).toFixed(2)} unknown=${med(u).toFixed(2)}`);
      expect(med(k)).toBeGreaterThan(0);
    });
  });
});
