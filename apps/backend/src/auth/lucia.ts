import { Lucia, TimeSpan } from 'lucia';
import { PrismaAdapter } from '@lucia-auth/adapter-prisma';
import { prisma } from '@volt/db';
import { sessionCookieSecure } from '../common/deploy-checks';

const adapter = new PrismaAdapter(prisma.session, prisma.user);

export const lucia = new Lucia(adapter, {
  // 30-day sliding expiry; refreshed on every sync request.
  sessionExpiresIn: new TimeSpan(30, 'd'),
  sessionCookie: {
    name: 'volt_session',
    expires: false,
    // F8-09: HttpOnly (Lucia default), host-only on the API host, Lax, and
    // only sent to /api. SessionGuard honours it only with a WEB_ORIGINS Origin.
    attributes: {
      // 8b review: https web origin or API, or production (common/deploy-checks.ts).
      secure: sessionCookieSecure(process.env),
      sameSite: 'lax',
      path: '/api',
    },
  },
  getUserAttributes: (attrs) => ({
    email: attrs.email,
    name: attrs.name,
    active: attrs.active,
    emailVerifiedAt: attrs.emailVerifiedAt,
  }),
  getSessionAttributes: (attrs) => ({
    deviceId: attrs.deviceId,
  }),
});

declare module 'lucia' {
  interface Register {
    Lucia: typeof lucia;
    DatabaseUserAttributes: {
      email: string;
      name: string;
      active: boolean;
      emailVerifiedAt: Date | null;
    };
    DatabaseSessionAttributes: {
      deviceId: string | null;
    };
  }
}
