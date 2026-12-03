// F2-04 / F2-05 server rules: tokens, enumeration, rate limits, invite role,
// verification gate, invite codes, soft team delete. DB-backed (pnpm test:db).
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { prisma, TeamRole, AuthTokenPurpose } from '@volt/db';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';

import { AuthService } from '../src/auth/auth.service';
import { hashAuthToken } from '../src/auth/auth-token';
import { lucia } from '../src/auth/lucia';
import { TeamService } from '../src/team/team.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { TeamController } from '../src/team/team.controller';
import { MailService } from '../src/mail/mail.service';
import type { MailMessage, MailTransport } from '../src/mail/mail.transport';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

class Capture implements MailTransport {
  sent: MailMessage[] = [];
  fail = false;
  async send(m: MailMessage) {
    if (this.fail) throw Object.assign(new Error('smtp down'), { code: 'ECONNREFUSED' });
    this.sent.push(m);
  }
  /** Raw token from the last link sent ("…/l#reset/<token>"). */
  lastToken(): string {
    const link = this.sent.at(-1)?.link ?? '';
    return link.slice(link.lastIndexOf('/') + 1);
  }
}

/** Fire-and-forget sends resolve on a later tick. */
const flush = () => new Promise((r) => setTimeout(r, 150));
const PUBLIC = 'https://api.volt.test';

describe.skipIf(!dbTestsEnabled())('F2-04/05 mail, tokens, invites', () => {
  let smtp: Capture;
  let mailOn: MailService;
  let authOn: AuthService;
  let teamsOn: TeamService;
  let ctlOn: TeamController;
  let consoleMail: Capture;
  let mailOff: MailService;
  let teamsOff: TeamService;

  let owner: RequestUser, viewer: RequestUser, invitee: RequestUser;
  let teamId: string;

  const mk = async (email: string, verified = true, password = 'x'): Promise<RequestUser> => {
    const u = await prisma.user.create({
      data: {
        email,
        name: email.split('@')[0]!,
        passwordHash: password === 'x' ? 'x' : await argon2.hash(password),
        emailVerifiedAt: verified ? new Date() : null,
      },
    });
    return { id: u.id, email: u.email, name: u.name };
  };

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    smtp = new Capture();
    mailOn = new MailService({ configured: true, publicUrl: PUBLIC, production: true }, smtp);
    authOn = new AuthService(mailOn);
    teamsOn = new TeamService(mailOn);
    ctlOn = new TeamController(teamsOn);
    consoleMail = new Capture();
    mailOff = new MailService({ configured: false, publicUrl: PUBLIC, production: false }, consoleMail);
    teamsOff = new TeamService(mailOff);

    owner = await mk('owner@volt.test');
    viewer = await mk('viewer@volt.test');
    invitee = await mk('invitee@volt.test');
    const t = await prisma.team.create({
      data: {
        name: 'Core <Team>',
        ownerId: owner.id,
        members: {
          create: [
            { userId: owner.id, role: TeamRole.OWNER },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    teamId = t.id;
  });

  // Fire-and-forget writes (audit rows, token issue on register) must land
  // before the next TRUNCATE, or Postgres reports a deadlock.
  afterEach(() => new Promise((r) => setTimeout(r, 60)));

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ── F2-05 forgot / reset ────────────────────────────────────────────────

  describe('forgot-password', () => {
    it('same body for known and unknown email; unknown writes nothing and sends nothing', async () => {
      const known = await authOn.forgotPassword(owner.email, '1.1.1.1');
      await flush();
      const unknown = await authOn.forgotPassword('nobody@volt.test', '1.1.1.1');
      await flush();
      expect(known).toEqual({ mailConfigured: true });
      expect(unknown).toEqual(known);
      expect(smtp.sent.length).toBe(1);
      expect(await prisma.authToken.count()).toBe(1);
    });

    it('stores only the sha256 hash; the raw token appears nowhere in the table', async () => {
      await authOn.forgotPassword(owner.email, '1.1.1.1');
      await flush();
      const raw = smtp.lastToken();
      expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(smtp.sent[0]!.link).toBe(`${PUBLIC}/l#reset/${raw}`);
      const rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>('SELECT * FROM auth_tokens');
      expect(rows.length).toBe(1);
      expect(rows[0]!.token_hash).toBe(hashAuthToken(raw));
      expect(JSON.stringify(rows)).not.toContain(raw);
      const ttl = (rows[0]!.expires_at as Date).getTime() - (rows[0]!.created_at as Date).getTime();
      expect(ttl).toBeGreaterThan(59 * 60_000);
      expect(ttl).toBeLessThanOrEqual(61 * 60_000);
    });

    it('per email: at most 3 tokens per hour, silently (still 200)', async () => {
      for (let i = 0; i < 5; i++) {
        expect(await authOn.forgotPassword(owner.email, `10.0.0.${i}`)).toEqual({ mailConfigured: true });
      }
      await flush();
      expect(await prisma.authToken.count({ where: { userId: owner.id } })).toBe(3);
      expect(smtp.sent.length).toBe(3);
    });

    it('per IP: 10 per hour, then 429 RATE_LIMITED for any email', async () => {
      for (let i = 0; i < 10; i++) await authOn.forgotPassword(`u${i}@nowhere.test`, '9.9.9.9');
      expect(await errOf(authOn.forgotPassword('other@nowhere.test', '9.9.9.9'))).toEqual({ code: 'RATE_LIMITED', status: 429 });
      expect(await errOf(authOn.forgotPassword('other@nowhere.test', '9.9.9.8'))).toBeNull();
    });

    it('issuing deletes tokens that expired more than a day ago (table stays bounded)', async () => {
      const old = new Date(Date.now() - 3 * 86_400_000);
      await prisma.authToken.create({
        data: { userId: viewer.id, purpose: AuthTokenPurpose.PASSWORD_RESET, tokenHash: 'h-old', email: viewer.email, expiresAt: old, createdAt: old },
      });
      const recent = new Date(Date.now() - 3_600_000);
      await prisma.authToken.create({
        data: { userId: viewer.id, purpose: AuthTokenPurpose.PASSWORD_RESET, tokenHash: 'h-recent', email: viewer.email, expiresAt: recent, createdAt: new Date(Date.now() - 2 * 3_600_000) },
      });
      await authOn.forgotPassword(owner.email, '1.1.1.1');
      await flush();
      const hashes = (await prisma.authToken.findMany()).map((t) => t.tokenHash);
      expect(hashes).not.toContain('h-old');
      expect(hashes).toContain('h-recent');
    });
  });

  describe('reset-password', () => {
    const issue = async (u: RequestUser) => {
      await authOn.forgotPassword(u.email, '1.1.1.1');
      await flush();
      return smtp.lastToken();
    };

    it('resets once, revokes all sessions, verifies the email, returns the email; second use fails', async () => {
      const u = await mk('reset@volt.test', false, 'old-password');
      await lucia.createSession(u.id, { deviceId: null });
      await lucia.createSession(u.id, { deviceId: null });
      const token = await issue(u);

      expect(await authOn.resetPassword({ token, password: 'new-password-1' }, '2.2.2.2')).toEqual({ email: u.email });
      const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(await argon2.verify(row.passwordHash, 'new-password-1')).toBe(true);
      expect(row.emailVerifiedAt).not.toBeNull();
      expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
      expect(await prisma.authToken.count({ where: { userId: u.id, purpose: AuthTokenPurpose.PASSWORD_RESET } })).toBe(0);

      expect(await errOf(authOn.resetPassword({ token, password: 'another-pass' }, '2.2.2.2'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
      // login works with the new password
      const login = await authOn.login({ email: u.email, password: 'new-password-1' });
      expect(login.user.id).toBe(u.id);
    });

    it('concurrent use of one token: exactly one succeeds', async () => {
      const u = await mk('race@volt.test');
      const token = await issue(u);
      const results = await Promise.all([
        errOf(authOn.resetPassword({ token, password: 'race-pass-1' }, '3.3.3.3')),
        errOf(authOn.resetPassword({ token, password: 'race-pass-2' }, '3.3.3.4')),
      ]);
      expect(results.filter((r) => r === null).length).toBe(1);
      expect(results.filter((r) => r?.code === 'TOKEN_INVALID').length).toBe(1);
    });

    it('expired token is rejected', async () => {
      const u = await mk('exp@volt.test');
      const token = await issue(u);
      await prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await errOf(authOn.resetPassword({ token, password: 'whatever-1' }, '2.2.2.2'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
    });

    it('a verification token cannot be used as a reset token', async () => {
      const u = await mk('cross@volt.test', false);
      await authOn.resendVerification(u.id, '4.4.4.4');
      await flush();
      const token = smtp.lastToken();
      expect(await errOf(authOn.resetPassword({ token, password: 'whatever-1' }, '2.2.2.2'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
    });

    it('IP: 20 failures per hour, then 429 even for a valid token', async () => {
      const u = await mk('ipfail@volt.test');
      const good = await issue(u);
      const bad = 'B'.repeat(43);
      for (let i = 0; i < 20; i++) {
        expect((await errOf(authOn.resetPassword({ token: bad, password: 'whatever-1' }, '5.5.5.5')))?.code).toBe('TOKEN_INVALID');
      }
      expect(await errOf(authOn.resetPassword({ token: good, password: 'whatever-1' }, '5.5.5.5'))).toEqual({ code: 'RATE_LIMITED', status: 429 });
      expect(await errOf(authOn.resetPassword({ token: good, password: 'whatever-1' }, '5.5.5.6'))).toBeNull();
    });

    it('reset clears the login lockout', async () => {
      const u = await mk('locked@volt.test', true, 'right-password');
      for (let i = 0; i < 5; i++) await errOf(authOn.login({ email: u.email, password: 'wrong' }));
      expect((await errOf(authOn.login({ email: u.email, password: 'right-password' })))?.code).toBe('ACCOUNT_LOCKED');
      const token = await issue(u);
      await authOn.resetPassword({ token, password: 'brand-new-pass' }, '6.6.6.6');
      expect(await errOf(authOn.login({ email: u.email, password: 'brand-new-pass' }))).toBeNull();
    });

    it('change-password deletes outstanding reset tokens and still revokes sessions', async () => {
      const u = await mk('chg@volt.test', true, 'current-pass');
      const token = await issue(u);
      await lucia.createSession(u.id, { deviceId: null });
      await authOn.changePassword(u.id, { currentPassword: 'current-pass', newPassword: 'changed-pass' });
      expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
      expect(await errOf(authOn.resetPassword({ token, password: 'sneaky-pass' }, '7.7.7.7'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
    });
  });

  describe('accept race', () => {
    it('parallel accepts: exactly one succeeds, the rest 409, one membership', async () => {
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      const rs = await Promise.all([1, 2, 3].map(() => errOf(teamsOn.acceptInvite(invitee.id, inv.code, invitee.email))));
      expect(rs.filter((r) => r === null).length).toBe(1);
      expect(rs.filter((r) => r?.code === 'INVITE_ALREADY_ACCEPTED').length).toBe(2);
      expect(await prisma.teamMember.count({ where: { teamId, userId: invitee.id } })).toBe(1);
    });
  });

  describe('login lockout on the bounded limiter', () => {
    it('5 failures lock the account (429); success resets the counter', async () => {
      const u = await mk('lock2@volt.test', true, 'good-password');
      for (let i = 0; i < 4; i++) await errOf(authOn.login({ email: u.email, password: 'bad' }));
      expect(await errOf(authOn.login({ email: u.email, password: 'good-password' }))).toBeNull();
      for (let i = 0; i < 5; i++) expect((await errOf(authOn.login({ email: u.email, password: 'bad' })))?.code).toBe('INVALID_CREDENTIALS');
      expect(await errOf(authOn.login({ email: u.email.toUpperCase(), password: 'good-password' }))).toEqual({ code: 'ACCOUNT_LOCKED', status: 429 });
      expect(authOn.loginFailures.size).toBe(1);
    });
  });

  // ── F2-05 verification ─────────────────────────────────────────────────

  describe('verify-email', () => {
    it('register sends a verification mail when SMTP is configured; the link verifies once', async () => {
      const { userId } = await authOn.register({ email: 'new@volt.test', name: 'New', password: 'password-1' });
      await flush();
      expect(smtp.sent.length).toBe(1);
      expect(smtp.sent[0]!.link).toContain('/l#verify/');
      const token = smtp.lastToken();
      expect((await authOn.me(userId, null)).emailVerified).toBe(false);
      await authOn.verifyEmail(token, '8.8.8.8');
      const me = await authOn.me(userId, null);
      expect(me.emailVerified).toBe(true);
      expect(me.mailConfigured).toBe(true);
      expect(await errOf(authOn.verifyEmail(token, '8.8.8.8'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
    });

    it('register without SMTP sends nothing; me reports mailConfigured false', async () => {
      const authOff = new AuthService(mailOff);
      const { userId } = await authOff.register({ email: 'quiet@volt.test', name: 'Q', password: 'password-1' });
      await flush();
      expect(consoleMail.sent.length).toBe(0);
      expect(await authOff.me(userId, null)).toMatchObject({ emailVerified: false, mailConfigured: false });
    });

    it('production without SMTP: forgot and resend create no token rows and send nothing', async () => {
      const prodOff = new MailService({ configured: false, publicUrl: PUBLIC, production: true }, consoleMail);
      const authProdOff = new AuthService(prodOff);
      const u = await mk('prodoff@volt.test', false);
      expect(await authProdOff.forgotPassword(u.email, '1.9.9.9')).toEqual({ mailConfigured: false });
      await authProdOff.resendVerification(u.id, '1.9.9.9');
      await flush();
      expect(await prisma.authToken.count()).toBe(0);
      expect(consoleMail.sent.length).toBe(0);
    });

    it('expired verification token is rejected', async () => {
      const u = await mk('vexp@volt.test', false);
      await authOn.resendVerification(u.id, '1.2.3.4');
      await flush();
      await prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
      expect(await errOf(authOn.verifyEmail(smtp.lastToken(), '1.2.3.4'))).toEqual({ code: 'TOKEN_INVALID', status: 400 });
    });

    it('does not verify when the account email changed since the link was sent', async () => {
      const u = await mk('before@volt.test', false);
      await authOn.resendVerification(u.id, '1.2.3.4');
      await flush();
      await prisma.user.update({ where: { id: u.id }, data: { email: 'after@volt.test' } });
      expect((await errOf(authOn.verifyEmail(smtp.lastToken(), '1.2.3.4')))?.code).toBe('TOKEN_INVALID');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerifiedAt).toBeNull();
    });

    it('IP: 20 failures per hour, then 429', async () => {
      for (let i = 0; i < 20; i++) await errOf(authOn.verifyEmail('C'.repeat(43), '4.3.2.1'));
      expect(await errOf(authOn.verifyEmail('C'.repeat(43), '4.3.2.1'))).toEqual({ code: 'RATE_LIMITED', status: 429 });
    });

    it('resend: per user 3/h silently, per IP 10/h -> 429; verified user gets nothing', async () => {
      const u = await mk('resend@volt.test', false);
      for (let i = 0; i < 5; i++) await authOn.resendVerification(u.id, `20.0.0.${i}`);
      await flush();
      expect(smtp.sent.length).toBe(3);
      for (let i = 0; i < 10; i++) await authOn.resendVerification(owner.id, '30.0.0.1');
      await flush();
      expect(smtp.sent.length).toBe(3); // owner is verified
      expect(await errOf(authOn.resendVerification(owner.id, '30.0.0.1'))).toEqual({ code: 'RATE_LIMITED', status: 429 });
    });
  });

  // ── F2-04 invites ───────────────────────────────────────────────────────

  describe('invites', () => {
    it('invite with VIEWER role: mail sent with the /l link; accept creates a VIEWER membership', async () => {
      const inv = await ctlOn.invite(owner, teamId, { email: invitee.email, role: 'VIEWER' });
      expect(inv).toMatchObject({ role: 'VIEWER', mail: 'sent', mailConfigured: true, link: `${PUBLIC}/l#invite/${inv.code}` });
      expect(smtp.sent.length).toBe(1);
      expect(smtp.sent[0]!.to).toBe(invitee.email);
      expect(smtp.sent[0]!.html).toContain('Core &lt;Team&gt;');
      expect(smtp.sent[0]!.text).toContain(owner.email);
      await teamsOn.acceptInvite(invitee.id, inv.code, invitee.email);
      const m = await prisma.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId, userId: invitee.id } } });
      expect(m.role).toBe(TeamRole.VIEWER);
    });

    it('OWNER role is never granted by invite', async () => {
      expect((await errOf(teamsOn.invite(owner.id, teamId, invitee.email, 'OWNER' as never)))?.status).toBe(400);
      expect(await prisma.teamInvite.count()).toBe(0);
    });

    it('no SMTP: invite created, mail "disabled", link returned, no verification needed', async () => {
      const unverifiedOwner = await mk('uo@volt.test', false);
      const t = await prisma.team.create({
        data: { name: 'T2', ownerId: unverifiedOwner.id, members: { create: [{ userId: unverifiedOwner.id, role: TeamRole.OWNER }] } },
      });
      const inv = await teamsOff.invite(unverifiedOwner.id, t.id, 'someone@volt.test');
      expect(inv).toMatchObject({ mail: 'disabled', mailConfigured: false, role: 'EDITOR' });
      expect(inv.link).toBe(`${PUBLIC}/l#invite/${inv.code}`);
      const unverifiedInvitee = await mk('someone@volt.test', false);
      await teamsOff.acceptInvite(unverifiedInvitee.id, inv.code, unverifiedInvitee.email);
    });

    it('SMTP failure: invite still created, mail "failed"', async () => {
      smtp.fail = true;
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      expect(inv.mail).toBe('failed');
      expect(await prisma.teamInvite.count({ where: { id: inv.id } })).toBe(1);
    });

    it('with SMTP: unverified owner cannot send, unverified invitee cannot accept or preview (403 EMAIL_NOT_VERIFIED)', async () => {
      await prisma.user.update({ where: { id: owner.id }, data: { emailVerifiedAt: null } });
      expect(await errOf(teamsOn.invite(owner.id, teamId, invitee.email))).toEqual({ code: 'EMAIL_NOT_VERIFIED', status: 403 });
      await prisma.user.update({ where: { id: owner.id }, data: { emailVerifiedAt: new Date() } });
      const inv = await teamsOn.invite(owner.id, teamId, 'late@volt.test');
      const late = await mk('late@volt.test', false);
      expect(await errOf(teamsOn.acceptInvite(late.id, inv.code, late.email))).toEqual({ code: 'EMAIL_NOT_VERIFIED', status: 403 });
      expect(await errOf(teamsOn.previewInvite(late.id, inv.code, late.email))).toEqual({ code: 'EMAIL_NOT_VERIFIED', status: 403 });
    });

    it('preview returns team, inviter, role, expiry and writes nothing', async () => {
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email, 'VIEWER');
      const before = await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } });
      const p = await ctlOn.previewInvite(invitee, inv.code);
      expect(p).toEqual({ teamName: 'Core <Team>', inviterName: owner.name, role: 'VIEWER', expiresAt: before.expiresAt.toISOString() });
      const after = await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } });
      expect(after).toEqual(before);
      expect(await prisma.teamMember.count({ where: { teamId, userId: invitee.id } })).toBe(0);
      expect((await errOf(teamsOn.previewInvite(viewer.id, inv.code, viewer.email)))?.code).toBe('INVITE_EMAIL_MISMATCH');
    });

    it('cancel: owner hard-deletes (slot freed); other team id -> 404; non-owner -> 403', async () => {
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      expect((await errOf(ctlOn.cancelInvite(viewer, teamId, inv.id)))?.status).toBe(403);
      const other = await prisma.team.create({
        data: { name: 'Other', ownerId: owner.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }] } },
      });
      expect(await errOf(ctlOn.cancelInvite(owner, other.id, inv.id))).toEqual({ code: 'INVITE_NOT_FOUND', status: 404 });
      expect(await errOf(ctlOn.cancelInvite(owner, teamId, randomUUID()))).toEqual({ code: 'INVITE_NOT_FOUND', status: 404 });
      expect((await new EntitlementService().memberUsage(teamId)).pendingInvites).toBe(1);
      await ctlOn.cancelInvite(owner, teamId, inv.id);
      expect(await prisma.teamInvite.count()).toBe(0);
      expect((await new EntitlementService().memberUsage(teamId)).pendingInvites).toBe(0);
    });

    it('resend: same code, expiry pushed, mail again; 1 per invite per 60 s -> 429', async () => {
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      await prisma.teamInvite.update({ where: { id: inv.id }, data: { expiresAt: new Date(Date.now() + 86_400_000) } });
      const r = await ctlOn.resendInvite(owner, teamId, inv.id);
      expect(r.code).toBe(inv.code);
      expect(r.mail).toBe('sent');
      expect(new Date(r.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
      expect(smtp.sent.length).toBe(2);
      expect(await errOf(ctlOn.resendInvite(owner, teamId, inv.id))).toEqual({ code: 'RATE_LIMITED', status: 429 });
      expect((await errOf(ctlOn.resendInvite(viewer, teamId, inv.id)))?.status).toBe(403);
    });

    it('resend: 20 per owner per hour', async () => {
      for (let i = 0; i < 20; i++) teamsOn.resendPerOwner.hit(owner.id);
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      expect(await errOf(ctlOn.resendInvite(owner, teamId, inv.id))).toEqual({ code: 'RATE_LIMITED', status: 429 });
    });

    it('getDetail: owner sees invite codes, viewer does not', async () => {
      const inv = await teamsOn.invite(owner.id, teamId, invitee.email);
      const asOwner = await ctlOn.getDetail(owner, teamId);
      expect(asOwner.invites[0]).toMatchObject({ code: inv.code });
      const asViewer = await ctlOn.getDetail(viewer, teamId);
      expect(asViewer.invites.length).toBe(1);
      expect(asViewer.invites[0]).not.toHaveProperty('code');
      expect(JSON.stringify(asViewer)).not.toContain(inv.code);
    });
  });

  // ── Team delete keeps workspaces recoverable ────────────────────────────

  describe('team delete', () => {
    it('team workspaces move to the deleting owner, soft-deleted in the same step, data kept', async () => {
      const ws = await prisma.workspace.create({ data: { name: 'Shared', ownerTeamId: teamId } });
      const oldDeleted = new Date(Date.now() - 5 * 86_400_000);
      const ws2 = await prisma.workspace.create({ data: { name: 'Gone', ownerTeamId: teamId, deletedAt: oldDeleted } });
      await prisma.collection.create({ data: { id: randomUUID(), workspaceId: ws.id, name: 'C', revision: 1n } });

      expect((await errOf(ctlOn.delete(viewer, teamId)))?.status).toBe(403);
      await ctlOn.delete(owner, teamId);

      expect(await prisma.team.count({ where: { id: teamId } })).toBe(0);
      const after = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
      expect(after.ownerTeamId).toBeNull();
      expect(after.ownerUserId).toBe(owner.id);
      expect(after.deletedAt).not.toBeNull();
      expect(await prisma.collection.count({ where: { workspaceId: ws.id } })).toBe(1);
      const after2 = await prisma.workspace.findUniqueOrThrow({ where: { id: ws2.id } });
      expect(after2.deletedAt?.getTime()).toBe(oldDeleted.getTime());
      expect(after2.ownerUserId).toBe(owner.id);
    });
  });
});
