"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
var AuthService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
const common_1 = require("@nestjs/common");
const argon2_1 = __importDefault(require("argon2"));
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const mail_service_1 = require("../mail/mail.service");
const lucia_1 = require("./lucia");
const auth_token_1 = require("./auth-token");
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Device row of a web account-area session (F8-09). */
const WEB_DEVICE = { label: 'Web browser', platform: 'web', appVersion: 'web' };
function rateLimited() {
    return new app_error_1.AppError('RATE_LIMITED', 429);
}
let AuthService = AuthService_1 = class AuthService {
    mail;
    logger = new common_1.Logger(AuthService_1.name);
    // All limiters are bounded (10k keys) and timer-free (F2.md).
    /** Failed logins per lower-cased email: the 5th failure locks the account
     *  for 15 min from that failure (as before F2). */
    loginFailures = new rate_limit_1.FixedWindowLimiter({
        max: MAX_FAILED_ATTEMPTS,
        windowMs: LOCKOUT_MS,
        lockOnLimit: true,
    });
    /** forgot-password requests per IP. */
    forgotByIp = new rate_limit_1.FixedWindowLimiter({ max: 10, windowMs: HOUR_MS });
    /** Failed reset-password attempts per IP. */
    resetFailByIp = new rate_limit_1.FixedWindowLimiter({ max: 20, windowMs: HOUR_MS });
    /** Failed verify-email attempts per IP. */
    verifyFailByIp = new rate_limit_1.FixedWindowLimiter({ max: 20, windowMs: HOUR_MS });
    /** resend-verification requests per IP. */
    resendByIp = new rate_limit_1.FixedWindowLimiter({ max: 10, windowMs: HOUR_MS, maxKeys: 2_000 });
    /** register attempts per IP, IPv6 per /64 (8b review). Invited addresses are not counted. */
    registerByIp = new rate_limit_1.FixedWindowLimiter({ max: 50, windowMs: HOUR_MS, maxKeys: 5_000 });
    /** Failed logins per IP (8b review): caps credential stuffing across many
     *  emails and how many accounts one address can lock out. */
    loginFailByIp = new rate_limit_1.FixedWindowLimiter({ max: 30, windowMs: LOCKOUT_MS });
    constructor(mail) {
        this.mail = mail;
    }
    async register(input, ip) {
        // A pending company/team invite to this address is not counted (a whole
        // office signing up behind one NAT after an invite wave).
        if (ip && !(await this.hasPendingInvite(input.email)) && !this.registerByIp.hit((0, rate_limit_1.ipKey)(ip)).allowed) {
            throw rateLimited();
        }
        const existing = await db_1.prisma.user.findUnique({ where: { email: input.email } });
        if (existing)
            throw new app_error_1.AppError('EMAIL_TAKEN', 409);
        const passwordHash = await argon2_1.default.hash(input.password);
        const user = await db_1.prisma.user.create({
            data: {
                email: input.email,
                passwordHash,
                name: input.name,
            },
        });
        if (this.mail.configured) {
            // Fire-and-forget: the response never waits on SMTP.
            this.mail.background(this.issueToken(user.id, user.email, db_1.AuthTokenPurpose.EMAIL_VERIFY).then((token) => token ? this.mail.sendVerification({ to: user.email, token }) : undefined), 'verification');
        }
        return { userId: user.id };
    }
    /**
     * Login with optional device info. If `device` is provided, a Device row is
     * upserted (matched by userId + label) and the session is bound to it.
     */
    async login(input, ip) {
        // Checked before the per-email lockout, so a blocked address cannot lock more accounts.
        if (ip && this.loginFailByIp.isLimited((0, rate_limit_1.ipKey)(ip)))
            throw rateLimited();
        const key = input.email.toLowerCase();
        if (this.loginFailures.isLimited(key)) {
            throw new app_error_1.AppError('ACCOUNT_LOCKED', 429, 'Too many failed attempts. Try again later.');
        }
        const user = await db_1.prisma.user.findFirst({
            where: { email: input.email, active: true },
        });
        if (!user) {
            this.recordFailure(key, ip);
            throw new app_error_1.AppError('INVALID_CREDENTIALS', 401);
        }
        const valid = await argon2_1.default.verify(user.passwordHash, input.password);
        if (!valid) {
            this.recordFailure(key, ip);
            throw new app_error_1.AppError('INVALID_CREDENTIALS', 401);
        }
        this.loginFailures.reset(key);
        // F8-09: a web sign-in is a "web" device, so it shows up in "log out this device".
        const deviceInput = input.client === 'web' ? WEB_DEVICE : input.device;
        const deviceId = deviceInput ? await this.upsertDevice(user.id, deviceInput) : null;
        const session = await lucia_1.lucia.createSession(user.id, { deviceId });
        return { sessionId: session.id, user, deviceId };
    }
    /**
     * Find-or-create device by (userId, label). No composite unique
     * constraint in schema (a user can intentionally have multiple
     * sessions on the "same machine" — different OS users).
     * We match label exactly; if a duplicate exists, the user can revoke
     * either from settings.
     */
    async upsertDevice(userId, d) {
        const existing = await db_1.prisma.device.findFirst({ where: { userId, label: d.label } });
        const device = existing
            ? await db_1.prisma.device.update({
                where: { id: existing.id },
                data: { platform: d.platform, appVersion: d.appVersion, lastSeenAt: new Date() },
            })
            : await db_1.prisma.device.create({
                data: { userId, label: d.label, platform: d.platform, appVersion: d.appVersion },
            });
        return device.id;
    }
    // ── F8-09: desktop -> web handoff ────────────────────────
    /** One-time token (60 s) the desktop puts in the web URL; null when rate-limited. */
    async createWebHandoff(userId, email) {
        return this.issueToken(userId, email, db_1.AuthTokenPurpose.WEB_HANDOFF);
    }
    /** Consumes a handoff token once and opens a web session (cookie set by the controller). */
    async exchangeWebHandoff(rawToken) {
        const now = new Date();
        const token = await db_1.prisma.authToken.findUnique({ where: { tokenHash: (0, auth_token_1.hashAuthToken)(rawToken) } });
        if (!token || token.purpose !== db_1.AuthTokenPurpose.WEB_HANDOFF)
            throw new app_error_1.AppError('TOKEN_INVALID', 400);
        const claimed = await db_1.prisma.authToken.updateMany({
            where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
            data: { usedAt: now },
        });
        if (claimed.count !== 1)
            throw new app_error_1.AppError('TOKEN_INVALID', 400);
        const user = await db_1.prisma.user.findUnique({ where: { id: token.userId } });
        if (!user?.active)
            throw new app_error_1.AppError('TOKEN_INVALID', 400);
        const deviceId = await this.upsertDevice(user.id, WEB_DEVICE);
        const session = await lucia_1.lucia.createSession(user.id, { deviceId });
        return { sessionId: session.id, user, deviceId };
    }
    async logout(sessionId) {
        await lucia_1.lucia.invalidateSession(sessionId);
    }
    async me(userId, currentDeviceId) {
        const user = await db_1.prisma.user.findUniqueOrThrow({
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
            teams: user.memberships.map((m) => ({
                id: m.team.id,
                name: m.team.name,
                role: m.role,
            })),
            devices: user.devices.map((d) => ({
                id: d.id,
                label: d.label,
                platform: d.platform,
                appVersion: d.appVersion,
                lastSeenAt: d.lastSeenAt.toISOString(),
                current: d.id === currentDeviceId,
            })),
        };
    }
    async changePassword(userId, input) {
        const user = await db_1.prisma.user.findUniqueOrThrow({ where: { id: userId } });
        const valid = await argon2_1.default.verify(user.passwordHash, input.currentPassword);
        if (!valid)
            throw new app_error_1.AppError('INVALID_CREDENTIALS', 401, 'Current password is wrong.');
        const newHash = await argon2_1.default.hash(input.newPassword);
        await db_1.prisma.$transaction([
            db_1.prisma.user.update({
                where: { id: userId },
                data: { passwordHash: newHash },
            }),
            // An outstanding reset link must not undo a password the user just chose.
            db_1.prisma.authToken.deleteMany({
                where: { userId, purpose: db_1.AuthTokenPurpose.PASSWORD_RESET },
            }),
        ]);
        await lucia_1.lucia.invalidateUserSessions(userId);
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
    async forgotPassword(email, ip) {
        if (!this.forgotByIp.hit(ip).allowed)
            throw rateLimited();
        // Lookup, token issue and send all run after the reply, so known and
        // unknown emails answer in the same time with the same body.
        this.mail.background(this.issuePasswordReset(email), 'password reset');
        return { mailConfigured: this.mail.configured };
    }
    /** Background half of forgotPassword. Unknown email: no write, no mail. */
    async issuePasswordReset(email) {
        const user = await db_1.prisma.user.findFirst({
            where: { email, active: true },
            select: { id: true, email: true },
        });
        if (!user || !this.canDeliver())
            return;
        const token = await this.issueToken(user.id, user.email, db_1.AuthTokenPurpose.PASSWORD_RESET);
        if (token)
            await this.mail.sendPasswordReset({ to: user.email, token });
    }
    async resetPassword(input, ip) {
        if (this.resetFailByIp.isLimited(ip))
            throw rateLimited();
        const fail = () => {
            this.resetFailByIp.hit(ip);
            return new app_error_1.AppError('TOKEN_INVALID', 400);
        };
        const tokenHash = (0, auth_token_1.hashAuthToken)(input.token);
        const now = new Date();
        // Cheap pre-check so a bad token never costs an argon2 hash.
        const token = await db_1.prisma.authToken.findUnique({ where: { tokenHash } });
        if (!token ||
            token.purpose !== db_1.AuthTokenPurpose.PASSWORD_RESET ||
            token.usedAt ||
            token.expiresAt <= now) {
            throw fail();
        }
        const passwordHash = await argon2_1.default.hash(input.password);
        const user = await db_1.prisma.$transaction(async (tx) => {
            // Atomic single use: only one concurrent request can flip usedAt.
            const consumed = await tx.authToken.updateMany({
                where: {
                    tokenHash,
                    purpose: db_1.AuthTokenPurpose.PASSWORD_RESET,
                    usedAt: null,
                    expiresAt: { gt: new Date() },
                },
                data: { usedAt: new Date() },
            });
            if (consumed.count !== 1)
                return null;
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
                where: { userId: token.userId, purpose: db_1.AuthTokenPurpose.PASSWORD_RESET },
            });
            return updated;
        });
        if (!user)
            throw fail();
        await lucia_1.lucia.invalidateUserSessions(user.id);
        this.loginFailures.reset(user.email.toLowerCase());
        return { email: user.email };
    }
    async verifyEmail(rawToken, ip) {
        if (this.verifyFailByIp.isLimited(ip))
            throw rateLimited();
        const tokenHash = (0, auth_token_1.hashAuthToken)(rawToken);
        const ok = await db_1.prisma.$transaction(async (tx) => {
            const consumed = await tx.authToken.updateMany({
                where: {
                    tokenHash,
                    purpose: db_1.AuthTokenPurpose.EMAIL_VERIFY,
                    usedAt: null,
                    expiresAt: { gt: new Date() },
                },
                data: { usedAt: new Date() },
            });
            if (consumed.count !== 1)
                return false;
            const token = await tx.authToken.findUniqueOrThrow({ where: { tokenHash } });
            const user = await tx.user.findUnique({ where: { id: token.userId } });
            // Only verifies the address the link was sent to (safe if email
            // change is added later).
            if (!user || user.email !== token.email)
                return false;
            if (user.emailVerifiedAt == null) {
                await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
            }
            await tx.authToken.deleteMany({
                where: { userId: user.id, purpose: db_1.AuthTokenPurpose.EMAIL_VERIFY },
            });
            return true;
        });
        if (!ok) {
            this.verifyFailByIp.hit(ip);
            throw new app_error_1.AppError('TOKEN_INVALID', 400);
        }
    }
    /** 204 in every non-429 case; per-user cap (3/h) is silent. */
    async resendVerification(userId, ip) {
        if (!this.resendByIp.hit(ip).allowed)
            throw rateLimited();
        const user = await db_1.prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true, emailVerifiedAt: true },
        });
        if (!user || user.emailVerifiedAt || !this.canDeliver())
            return;
        const token = await this.issueToken(user.id, user.email, db_1.AuthTokenPurpose.EMAIL_VERIFY);
        if (token) {
            this.mail.background(this.mail.sendVerification({ to: user.email, token }), 'verification');
        }
    }
    /** False in production without SMTP: the mail would be suppressed, so a
     *  token row would be a useless write. In development the console
     *  transport prints the link, so tokens are still issued there. */
    canDeliver() {
        return this.mail.configured || !this.mail.production;
    }
    /**
     * Creates a token row (hash only) and returns the raw token, or null when
     * the user already got MAX_TOKENS_PER_HOUR of this purpose in the last hour.
     * Also deletes tokens that expired more than a day ago (indexed, no timer),
     * which keeps the table bounded.
     */
    async issueToken(userId, email, purpose) {
        const now = Date.now();
        await db_1.prisma.authToken.deleteMany({
            where: { expiresAt: { lt: new Date(now - auth_token_1.TOKEN_CLEANUP_GRACE_MS) } },
        });
        const raw = (0, auth_token_1.generateAuthToken)();
        const ttl = purpose === db_1.AuthTokenPurpose.PASSWORD_RESET
            ? auth_token_1.RESET_TOKEN_TTL_MS
            : purpose === db_1.AuthTokenPurpose.WEB_HANDOFF
                ? auth_token_1.HANDOFF_TOKEN_TTL_MS
                : auth_token_1.VERIFY_TOKEN_TTL_MS;
        const maxPerHour = purpose === db_1.AuthTokenPurpose.WEB_HANDOFF ? auth_token_1.MAX_HANDOFF_TOKENS_PER_HOUR : auth_token_1.MAX_TOKENS_PER_HOUR;
        const created = await db_1.prisma.$transaction(async (tx) => {
            // Serialises count-then-create per (user, purpose) so parallel requests
            // can't exceed the cap. Released at commit; no table lock.
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`auth_token:${userId}:${purpose}`}::text))`;
            const recent = await tx.authToken.count({
                where: { userId, purpose, createdAt: { gt: new Date(now - HOUR_MS) } },
            });
            if (recent >= maxPerHour)
                return false;
            await tx.authToken.create({
                data: {
                    userId,
                    purpose,
                    tokenHash: (0, auth_token_1.hashAuthToken)(raw),
                    email,
                    expiresAt: new Date(now + ttl),
                },
            });
            return true;
        });
        if (!created)
            return null;
        return raw;
    }
    async revokeDevice(userId, deviceId) {
        const device = await db_1.prisma.device.findFirst({
            where: { id: deviceId, userId },
        });
        if (!device)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404, 'Device not found.');
        // Invalidate all sessions bound to this device
        await db_1.prisma.session.deleteMany({ where: { deviceId } });
        await db_1.prisma.device.delete({ where: { id: deviceId } });
    }
    async hasPendingInvite(email) {
        const n = await db_1.prisma.teamInvite.count({
            where: { email: { equals: email.trim(), mode: 'insensitive' }, acceptedAt: null, expiresAt: { gt: new Date() } },
        });
        return n > 0;
    }
    recordFailure(key, ip) {
        if (ip)
            this.loginFailByIp.hit((0, rate_limit_1.ipKey)(ip));
        this.loginFailures.hit(key);
        if (this.loginFailures.isLimited(key)) {
            // No address in logs.
            this.logger.warn('Account locked after repeated failed logins');
        }
    }
};
exports.AuthService = AuthService;
exports.AuthService = AuthService = AuthService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [mail_service_1.MailService])
], AuthService);
//# sourceMappingURL=auth.service.js.map