import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { parse as parseCookie } from 'cookie';
import type { Request } from 'express';
import { prisma } from '@volt/db';

import { lucia } from './lucia';
import { isWebOrigin } from '../common/web-origins';
import type { RequestWithUser } from '../common/decorators/current-user.decorator';

@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const sessionId = extractSessionId(request);

    if (!sessionId) {
      throw new UnauthorizedException('No session.');
    }

    const { session, user } = await lucia.validateSession(sessionId);

    if (!session || !user) {
      throw new UnauthorizedException('Invalid or expired session.');
    }

    if (!user.active) {
      throw new UnauthorizedException('Account disabled.');
    }

    request.sessionId = session.id;
    request.deviceId = session.deviceId ?? undefined;
    request.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerifiedAt != null,
    };

    // Bump device lastSeen — best-effort, no await
    if (session.deviceId) {
      prisma.device
        .update({
          where: { id: session.deviceId },
          data: { lastSeenAt: new Date() },
        })
        .catch(() => {
          /* device might have been revoked between guard check & update */
        });
    }

    return true;
  }
}

/**
 * Session id from the request (F8-09 order):
 * 1. Authorization: Bearer (desktop, CLI). Always wins over a cookie.
 * 2. ?token= only on the SSE stream (EventSource can't send headers).
 * 3. The `volt_session` cookie, only when Origin exactly matches
 *    WEB_ORIGINS. Without that Origin the cookie is ignored (CSRF guard).
 */
export function extractSessionId(request: Pick<Request, 'headers' | 'url'>): string | null {
  const authHeader = request.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  // Elsewhere a token in the URL would end up in logs.
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname.endsWith('/sync/stream')) {
    const token = url.searchParams.get('token');
    if (token) return token;
  }

  const cookieHeader = request.headers.cookie;
  const origin = request.headers.origin;
  if (cookieHeader && isWebOrigin(typeof origin === 'string' ? origin : undefined)) {
    const fromCookie = parseCookie(cookieHeader)[lucia.sessionCookieName];
    if (fromCookie) return fromCookie;
  }

  return null;
}
