import { Injectable, Logger } from '@nestjs/common';
import { prisma, AuthTokenPurpose, type User } from '@volt/db';
import type { GoogleExchangeInput } from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter, ipKey } from '../common/rate-limit';
import { generateAuthToken, hashAuthToken } from './auth-token';
import { AuthService } from './auth.service';
import {
  DESKTOP_CODE_TTL_MS,
  googleConfigFromEnv,
  HttpGoogleGateway,
  pkceChallenge,
  type GoogleConfig,
  type GoogleGateway,
  type GoogleIdentity,
} from './google';

const HOUR_MS = 60 * 60 * 1000;

/** Why a Google sign-in was refused; shown to the person as a short message. */
export type GoogleRefusal = 'unverified' | 'disabled' | 'failed';

export class GoogleSignInError extends Error {
  constructor(readonly reason: GoogleRefusal) {
    super(`google sign-in refused: ${reason}`);
  }
}

/** The desktop code is bound to the app's PKCE challenge through its hash. */
function desktopCodeHash(code: string, challenge: string): string {
  return hashAuthToken(`${code}.${challenge}`);
}

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);
  readonly config: GoogleConfig | null;
  private readonly gateway: GoogleGateway | null;

  /** Started sign-ins per IP. */
  readonly startByIp = new FixedWindowLimiter({ max: 60, windowMs: HOUR_MS, maxKeys: 5_000 });
  /** Failed desktop exchanges per IP. */
  readonly exchangeFailByIp = new FixedWindowLimiter({ max: 20, windowMs: HOUR_MS });

  constructor(
    private readonly auth: AuthService,
    config: GoogleConfig | null = googleConfigFromEnv(process.env),
    gateway?: GoogleGateway,
  ) {
    this.config = config;
    this.gateway = gateway ?? (config ? new HttpGoogleGateway(config) : null);
  }

  get configured(): boolean {
    return this.config !== null;
  }

  requireConfig(): GoogleConfig {
    if (!this.config) throw new AppError('GOOGLE_NOT_CONFIGURED', 404);
    return this.config;
  }

  hitStart(ip: string): void {
    if (!this.startByIp.hit(ipKey(ip)).allowed) throw new AppError('RATE_LIMITED', 429);
  }

  /** Authorization code -> the account it belongs to (found, linked or created). */
  async signIn(code: string, flow: { verifier: string; nonce: string }): Promise<User> {
    if (!this.gateway) throw new AppError('GOOGLE_NOT_CONFIGURED', 404);
    let identity: GoogleIdentity;
    try {
      identity = await this.gateway.identify(code, flow);
    } catch (e) {
      this.logger.warn((e as Error).message);
      throw new GoogleSignInError('failed');
    }
    return this.resolveUser(identity);
  }

  /**
   * 1. Known Google id: that account.
   * 2. Same address as an existing account: link it. An account that never
   *    proved its address loses its password and sessions here, so whoever
   *    registered the address first cannot keep a way in.
   * 3. Otherwise a new account, already verified, without a password.
   * Google must report the address as verified for 2 and 3.
   */
  async resolveUser(identity: GoogleIdentity): Promise<User> {
    const known = await prisma.user.findUnique({ where: { googleSub: identity.sub } });
    if (known) {
      if (!known.active) throw new GoogleSignInError('disabled');
      return known;
    }
    if (!identity.emailVerified) throw new GoogleSignInError('unverified');

    const existing = await prisma.user.findFirst({
      where: { email: { equals: identity.email, mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      if (!existing.active) throw new GoogleSignInError('disabled');
      // Linked to another Google account already: never re-point it.
      if (existing.googleSub) throw new GoogleSignInError('failed');
      const proven = existing.emailVerifiedAt != null;
      const [linked] = await prisma.$transaction([
        prisma.user.update({
          where: { id: existing.id },
          data: {
            googleSub: identity.sub,
            ...(proven ? {} : { emailVerifiedAt: new Date(), passwordHash: null }),
          },
        }),
        ...(proven
          ? []
          : [
              prisma.authToken.deleteMany({ where: { userId: existing.id } }),
              prisma.session.deleteMany({ where: { userId: existing.id } }),
            ]),
      ]);
      return linked;
    }

    try {
      return await prisma.user.create({
        data: {
          email: identity.email,
          name: identity.name ?? identity.email.split('@')[0]!.slice(0, 120),
          passwordHash: null,
          googleSub: identity.sub,
          emailVerifiedAt: new Date(),
        },
      });
    } catch (e) {
      // Two callbacks for the same new person at once: the other one won.
      if ((e as { code?: string }).code === 'P2002') {
        const again = await prisma.user.findUnique({ where: { googleSub: identity.sub } });
        if (again?.active) return again;
      }
      throw e;
    }
  }

  /** Website: a browser session (the controller sets the cookie). */
  async openWebSession(user: User): Promise<string> {
    return (await this.auth.openSession(user.id, 'web')).sessionId;
  }

  /** Desktop: a 60 s single-use code, redeemable only with the app's verifier. */
  async issueDesktopCode(user: User, challenge: string): Promise<string> {
    const code = generateAuthToken();
    await prisma.authToken.create({
      data: {
        userId: user.id,
        purpose: AuthTokenPurpose.DESKTOP_SIGNIN,
        tokenHash: desktopCodeHash(code, challenge),
        email: user.email,
        expiresAt: new Date(Date.now() + DESKTOP_CODE_TTL_MS),
      },
    });
    return code;
  }

  async exchangeDesktopCode(input: GoogleExchangeInput, ip: string) {
    const key = ipKey(ip);
    if (this.exchangeFailByIp.isLimited(key)) throw new AppError('RATE_LIMITED', 429);
    const now = new Date();
    const claimed = await prisma.authToken.updateMany({
      where: {
        tokenHash: desktopCodeHash(input.code, pkceChallenge(input.verifier)),
        purpose: AuthTokenPurpose.DESKTOP_SIGNIN,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });
    const token =
      claimed.count === 1
        ? await prisma.authToken.findUnique({
            where: { tokenHash: desktopCodeHash(input.code, pkceChallenge(input.verifier)) },
          })
        : null;
    const user = token ? await prisma.user.findUnique({ where: { id: token.userId } }) : null;
    if (!user?.active) {
      this.exchangeFailByIp.hit(key);
      throw new AppError('TOKEN_INVALID', 400);
    }
    const { sessionId, deviceId } = await this.auth.openSession(user.id, input.device ?? null);
    return { sessionId, user, deviceId };
  }
}
