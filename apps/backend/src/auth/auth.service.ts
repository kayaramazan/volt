import { Injectable, Logger } from '@nestjs/common';
import argon2 from 'argon2';
import { prisma, AuthTokenPurpose } from '@volt/db';
import type {
  ChangePasswordInput,
  ForgotPasswordOutput,
  LoginInput,
  MeOutput,
  RegisterInput,
  ResetPasswordInput,
  ResetPasswordOutput,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter, ipKey } from '../common/rate-limit';
import { MailService } from '../mail/mail.service';
import { lucia } from './lucia';
import {
  HANDOFF_TOKEN_TTL_MS,
  MAX_HANDOFF_TOKENS_PER_HOUR,
  MAX_TOKENS_PER_HOUR,
  RESET_TOKEN_TTL_MS,
  TOKEN_CLEANUP_GRACE_MS,
  VERIFY_TOKEN_TTL_MS,
  generateAuthToken,
  hashAuthToken,
} from './auth-token';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Device row of a web account-area session (F8-09). */
const WEB_DEVICE = { label: 'Web browser', platform: 'web', appVersion: 'web' } as const;

function rateLimited(): AppError {
  return new AppError('RATE_LIMITED', 429);
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // All limiters are bounded (10k keys) and timer-free (F2.md).
  /** Failed logins per lower-cased email: the 5th failure locks the account
   *  for 15 min from that failure (as before F2). */
  readonly loginFailures = new FixedWindowLimiter({
    max: MAX_FAILED_ATTEMPTS,
    windowMs: LOCKOUT_MS,
    lockOnLimit: true,
  });
  /** forgot-password requests per IP. */
  readonly forgotByIp = new FixedWindowLimiter({ max: 10, windowMs: HOUR_MS });
  /** Failed reset-password attempts per IP. */
  readonly resetFailByIp = new FixedWindowLimiter({ max: 20, windowMs: HOUR_MS });
  /** Failed verify-email attempts per IP. */
  readonly verifyFailByIp = new FixedWindowLimiter({ max: 20, windowMs: HOUR_MS });
  /** resend-verification requests per IP. */
  readonly resendByIp = new FixedWindowLimiter({ max: 10, windowMs: HOUR_MS, maxKeys: 2_000 });

  /** register attempts per IP, IPv6 per /64 (8b review). Invited addresses are not counted. */
  readonly registerByIp = new FixedWindowLimiter({ max: 50, windowMs: HOUR_MS, maxKeys: 5_000 });
  /** Failed logins per IP (8b review): caps credential stuffing across many
   *  emails and how many accounts one address can lock out. */
  readonly loginFailByIp = new FixedWindowLimiter({ max: 30, windowMs: LOCKOUT_MS });

  constructor(private readonly mail: MailService) {}

  async register(input: RegisterInput, ip?: string) {
    // A pending company/team invite to this address is not counted (a whole
    // office signing up behind one NAT after an invite wave).
    if (ip && !(await this.hasPendingInvite(input.email)) && !this.registerByIp.hit(ipKey(ip)).allowed) {
      throw rateLimited();
    }
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new AppError('EMAIL_TAKEN', 409);

    const passwordHash = await argon2.hash(input.password);
    const user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        name: input.name,
      },
    });

    if (this.mail.configured) {
      // Fire-and-forget: the response never waits on SMTP.
      this.mail.background(
        this.issueToken(user.id, user.email, AuthTokenPurpose.EMAIL_VERIFY).then((token) =>
          token ? this.mail.sendVerification({ to: user.email, token }) : undefined,
        ),
        'verification',
      );
    }

    return { userId: user.id };
  }

  /**
   * Login with optional device info. If `device` is provided, a Device row is
   * upserted (matched by userId + label) and the session is bound to it.
   */
  async login(input: LoginInput, ip?: string) {
    // Checked before the per-email lockout, so a blocked address cannot lock more accounts.
    if (ip && this.loginFailByIp.isLimited(ipKey(ip))) throw rateLimited();
    const key = input.email.toLowerCase();
    if (this.loginFailures.isLimited(key)) {
      throw new AppError('ACCOUNT_LOCKED', 429, 'Too many failed attempts. Try again later.');
    }

    const user = await prisma.user.findFirst({
      where: { email: input.email, active: true },
    });
    if (!user) {
      this.recordFailure(key, ip);
      throw new AppError('INVALID_CREDENTIALS', 401);
    }

    // A Google-only account has no password: same answer as a wrong one.
    const valid = user.passwordHash != null && (await argon2.verify(user.passwordHash, input.password));
    if (!valid) {
      this.recordFailure(key, ip);
      throw new AppError('INVALID_CREDENTIALS', 401);
    }

    this.loginFailures.reset(key);

    // F8-09: a web sign-in is a "web" device, so it shows up in "log out this device".
    const { sessionId, deviceId } = await this.openSession(user.id, input.client === 'web' ? 'web' : input.device ?? null);
    return { sessionId, user, deviceId };
  }

  /** A new session for an already authenticated user, bound to a device row when one is given. */
  async openSession(
    userId: string,
    device: 'web' | { label: string; platform: string; appVersion: string } | null,
  ): Promise<{ sessionId: string; deviceId: string | null }> {
    const deviceInput = device === 'web' ? WEB_DEVICE : device;
    const deviceId = deviceInput ? await this.upsertDevice(userId, deviceInput) : null;
    const session = await lucia.createSession(userId, { deviceId });
    return { sessionId: session.id, deviceId };
  }

  /**
   * Find-or-create device by (userId, label). No composite unique
   * constraint in schema (a user can intentionally have multiple
   * sessions on the "same machine" — different OS users).
   * We match label exactly; if a duplicate exists, the user can revoke
   * either from settings.
   */
  private async upsertDevice(
    userId: string,
    d: { label: string; platform: string; appVersion: string },
  ): Promise<string> {
    const existing = await prisma.device.findFirst({ where: { userId, label: d.label } });
    const device = existing
      ? await prisma.device.update({
          where: { id: existing.id },
          data: { platform: d.platform, appVersion: d.appVersion, lastSeenAt: new Date() },
        })
      : await prisma.device.create({
          data: { userId, label: d.label, platform: d.platform, appVersion: d.appVersion },
        });
    return device.id;
  }

  // ── F8-09: desktop -> web handoff ────────────────────────

  /** One-time token (60 s) the desktop puts in the web URL; null when rate-limited. */
  async createWebHandoff(userId: string, email: string): Promise<string | null> {
    return this.issueToken(userId, email, AuthTokenPurpose.WEB_HANDOFF);
  }

  /** Consumes a handoff token once and opens a web session (cookie set by the controller). */
  async exchangeWebHandoff(rawToken: string) {
    const now = new Date();
    const token = await prisma.authToken.findUnique({ where: { tokenHash: hashAuthToken(rawToken) } });
    if (!token || token.purpose !== AuthTokenPurpose.WEB_HANDOFF) throw new AppError('TOKEN_INVALID', 400);
    const claimed = await prisma.authToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw new AppError('TOKEN_INVALID', 400);
    const user = await prisma.user.findUnique({ where: { id: token.userId } });
    if (!user?.active) throw new AppError('TOKEN_INVALID', 400);
    const deviceId = await this.upsertDevice(user.id, WEB_DEVICE);
    const session = await lucia.createSession(user.id, { deviceId });
    return { sessionId: session.id, user, deviceId };
  }

  async logout(sessionId: string) {
    await lucia.invalidateSession(sessionId);
  }

  async me(userId: string, currentDeviceId: string | null): Promise<MeOutput> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: { include: { team: true } },
        devices: { orderBy: { lastSeenAt: 'desc' } },
      },
    });

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerifiedAt != null,
      mailConfigured: this.mail.configured,
      emailNotifications: user.emailNotifications,
      hasPassword: user.passwordHash != null,
      googleLinked: user.googleSub != null,
      teams: user.memberships.map((m) => ({
        id: m.team.id,
        name: m.team.name,
        role: m.role,
      })),
      devices: user.devices.map((d) => ({
        id: d.id,
        label: d.label,
        platform: d.platform as 'macos' | 'windows' | 'linux' | 'web',
        appVersion: d.appVersion,
        lastSeenAt: d.lastSeenAt.toISOString(),
        current: d.id === currentDeviceId,
      })),
    };
  }

  async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.passwordHash == null) throw new AppError('NO_PASSWORD', 400);
    const valid = await argon2.verify(user.passwordHash, input.currentPassword);
    if (!valid) throw new AppError('INVALID_CREDENTIALS', 401, 'Current password is wrong.');

    const newHash = await argon2.hash(input.newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { passwordHash: newHash },
      }),
      // An outstanding reset link must not undo a password the user just chose.
      prisma.authToken.deleteMany({
        where: { userId, purpose: AuthTokenPurpose.PASSWORD_RESET },
      }),
    ]);
    await lucia.invalidateUserSessions(userId);
    this.noticePasswordChanged(user.email, 'changed');
  }

  /** Tells the owner by mail; never delays or fails the request. */
  private noticePasswordChanged(to: string, how: 'changed' | 'reset'): void {
    if (!this.mail.configured) return;
    this.mail.background(this.mail.sendPasswordChanged({ to, how }), 'password changed');
  }

  // ─────────────────────────────────────────────────────────
  // Password reset and email verification (F2-05)
  // ─────────────────────────────────────────────────────────

  /**
   * Always returns the same body. Unknown email: no DB write, no mail. The
   * per-email cap (3/h) is silent; only the per-IP limit answers 429, which
   * says nothing about accounts. The send is fire-and-forget so response
   * time doesn't depend on SMTP.
   */
  async forgotPassword(email: string, ip: string): Promise<ForgotPasswordOutput> {
    if (!this.forgotByIp.hit(ip).allowed) throw rateLimited();
    // Lookup, token issue and send all run after the reply, so known and
    // unknown emails answer in the same time with the same body.
    this.mail.background(this.issuePasswordReset(email), 'password reset');
    return { mailConfigured: this.mail.configured };
  }

  /** Background half of forgotPassword. Unknown email: no write, no mail. */
  async issuePasswordReset(email: string): Promise<void> {
    const user = await prisma.user.findFirst({
      where: { email, active: true },
      select: { id: true, email: true },
    });
    if (!user || !this.canDeliver()) return;
    const token = await this.issueToken(user.id, user.email, AuthTokenPurpose.PASSWORD_RESET);
    if (token) await this.mail.sendPasswordReset({ to: user.email, token });
  }

  async resetPassword(input: ResetPasswordInput, ip: string): Promise<ResetPasswordOutput> {
    if (this.resetFailByIp.isLimited(ip)) throw rateLimited();
    const fail = () => {
      this.resetFailByIp.hit(ip);
      return new AppError('TOKEN_INVALID', 400);
    };

    const tokenHash = hashAuthToken(input.token);
    const now = new Date();
    // Cheap pre-check so a bad token never costs an argon2 hash.
    const token = await prisma.authToken.findUnique({ where: { tokenHash } });
    if (
      !token ||
      token.purpose !== AuthTokenPurpose.PASSWORD_RESET ||
      token.usedAt ||
      token.expiresAt <= now
    ) {
      throw fail();
    }

    const passwordHash = await argon2.hash(input.password);
    const user = await prisma.$transaction(async (tx) => {
      // Atomic single use: only one concurrent request can flip usedAt.
      const consumed = await tx.authToken.updateMany({
        where: {
          tokenHash,
          purpose: AuthTokenPurpose.PASSWORD_RESET,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) return null;

      const current = await tx.user.findUniqueOrThrow({ where: { id: token.userId } });
      const updated = await tx.user.update({
        where: { id: token.userId },
        data: {
          passwordHash,
          // The reset proves control of the mailbox it was sent to.
          ...(current.emailVerifiedAt == null && current.email === token.email
            ? { emailVerifiedAt: new Date() }
            : {}),
        },
        select: { id: true, email: true },
      });
      await tx.authToken.deleteMany({
        where: { userId: token.userId, purpose: AuthTokenPurpose.PASSWORD_RESET },
      });
      return updated;
    });
    if (!user) throw fail();

    await lucia.invalidateUserSessions(user.id);
    this.loginFailures.reset(user.email.toLowerCase());
    this.noticePasswordChanged(user.email, 'reset');
    return { email: user.email };
  }

  async verifyEmail(rawToken: string, ip: string): Promise<void> {
    if (this.verifyFailByIp.isLimited(ip)) throw rateLimited();
    const tokenHash = hashAuthToken(rawToken);

    const ok = await prisma.$transaction(async (tx) => {
      const consumed = await tx.authToken.updateMany({
        where: {
          tokenHash,
          purpose: AuthTokenPurpose.EMAIL_VERIFY,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) return false;
      const token = await tx.authToken.findUniqueOrThrow({ where: { tokenHash } });
      const user = await tx.user.findUnique({ where: { id: token.userId } });
      // Only verifies the address the link was sent to (safe if email
      // change is added later).
      if (!user || user.email !== token.email) return false;
      if (user.emailVerifiedAt == null) {
        await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
      }
      await tx.authToken.deleteMany({
        where: { userId: user.id, purpose: AuthTokenPurpose.EMAIL_VERIFY },
      });
      return true;
    });

    if (!ok) {
      this.verifyFailByIp.hit(ip);
      throw new AppError('TOKEN_INVALID', 400);
    }
  }

  /** 204 in every non-429 case; per-user cap (3/h) is silent. */
  async resendVerification(userId: string, ip: string): Promise<void> {
    if (!this.resendByIp.hit(ip).allowed) throw rateLimited();
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user || user.emailVerifiedAt || !this.canDeliver()) return;
    const token = await this.issueToken(user.id, user.email, AuthTokenPurpose.EMAIL_VERIFY);
    if (token) {
      this.mail.background(this.mail.sendVerification({ to: user.email, token }), 'verification');
    }
  }

  /** False in production without SMTP: the mail would be suppressed, so a
   *  token row would be a useless write. In development the console
   *  transport prints the link, so tokens are still issued there. */
  private canDeliver(): boolean {
    return this.mail.configured || !this.mail.production;
  }

  /**
   * Creates a token row (hash only) and returns the raw token, or null when
   * the user already got MAX_TOKENS_PER_HOUR of this purpose in the last hour.
   * Also deletes tokens that expired more than a day ago (indexed, no timer),
   * which keeps the table bounded.
   */
  async issueToken(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
  ): Promise<string | null> {
    const now = Date.now();
    await prisma.authToken.deleteMany({
      where: { expiresAt: { lt: new Date(now - TOKEN_CLEANUP_GRACE_MS) } },
    });
    const raw = generateAuthToken();
    const ttl =
      purpose === AuthTokenPurpose.PASSWORD_RESET
        ? RESET_TOKEN_TTL_MS
        : purpose === AuthTokenPurpose.WEB_HANDOFF
          ? HANDOFF_TOKEN_TTL_MS
          : VERIFY_TOKEN_TTL_MS;
    const maxPerHour = purpose === AuthTokenPurpose.WEB_HANDOFF ? MAX_HANDOFF_TOKENS_PER_HOUR : MAX_TOKENS_PER_HOUR;
    const created = await prisma.$transaction(async (tx) => {
      // Serialises count-then-create per (user, purpose) so parallel requests
      // can't exceed the cap. Released at commit; no table lock.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`auth_token:${userId}:${purpose}`}::text))`;
      const recent = await tx.authToken.count({
        where: { userId, purpose, createdAt: { gt: new Date(now - HOUR_MS) } },
      });
      if (recent >= maxPerHour) return false;
      await tx.authToken.create({
        data: {
          userId,
          purpose,
          tokenHash: hashAuthToken(raw),
          email,
          expiresAt: new Date(now + ttl),
        },
      });
      return true;
    });
    if (!created) return null;
    return raw;
  }

  async revokeDevice(userId: string, deviceId: string) {
    const device = await prisma.device.findFirst({
      where: { id: deviceId, userId },
    });
    if (!device) throw new AppError('NOT_TEAM_MEMBER', 404, 'Device not found.');

    // Invalidate all sessions bound to this device
    await prisma.session.deleteMany({ where: { deviceId } });
    await prisma.device.delete({ where: { id: deviceId } });
  }

  private async hasPendingInvite(email: string): Promise<boolean> {
    const n = await prisma.teamInvite.count({
      where: { email: { equals: email.trim(), mode: 'insensitive' }, acceptedAt: null, expiresAt: { gt: new Date() } },
    });
    return n > 0;
  }

  private recordFailure(key: string, ip?: string) {
    if (ip) this.loginFailByIp.hit(ipKey(ip));
    this.loginFailures.hit(key);
    if (this.loginFailures.isLimited(key)) {
      // No address in logs.
      this.logger.warn('Account locked after repeated failed logins');
    }
  }
}
