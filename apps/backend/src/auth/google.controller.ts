import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { parse as parseCookie } from 'cookie';
import type { Request, Response } from 'express';
import { GoogleExchangeInput, GoogleStartQuery, type AuthProvidersOutput } from '@volt/shared';

import { webAppUrl } from '../billing/polar.client';
import { AppError } from '../common/app.error';
import { sessionCookieSecure } from '../common/deploy-checks';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { clientIp } from './auth.controller';
import {
  flowCookieName,
  GOOGLE_STATE_TTL_S,
  googleAuthorizeUrl,
  parseFlowCookie,
  randomToken,
  safeEqual,
  serializeFlowCookie,
  type GoogleFlow,
} from './google';
import { GoogleAuthService, GoogleSignInError } from './google.service';
import { lucia } from './lucia';

/** Short reason codes the website and the desktop turn into a sentence. */
type Outcome = 'denied' | 'unverified' | 'disabled' | 'failed';

@Controller('auth')
export class GoogleAuthController {
  constructor(private readonly google: GoogleAuthService) {}

  /** Public: lets the sign-in screens decide whether to show the Google button. */
  @Get('providers')
  providers(): AuthProvidersOutput {
    return { google: this.google.configured };
  }

  /** Browser navigation: remembers the flow in a cookie and goes to Google. */
  @Get('google/start')
  start(@Req() req: Request, @Res() res: Response): void {
    const config = this.google.requireConfig();
    const parsed = GoogleStartQuery.safeParse(req.query);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400);
    this.google.hitStart(clientIp(req));
    const q = parsed.data;
    const base = {
      state: randomToken(),
      verifier: randomToken(),
      nonce: randomToken(),
      exp: Math.floor(Date.now() / 1000) + GOOGLE_STATE_TTL_S,
    };
    const flow: GoogleFlow =
      q.client === 'web'
        ? { ...base, client: 'web', next: q.next ?? '/account/' }
        : { ...base, client: 'desktop', port: q.port, challenge: q.challenge };
    res.setHeader('Set-Cookie', serializeFlowCookie(flow, sessionCookieSecure(process.env)));
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, googleAuthorizeUrl(config, flow));
  }

  /** Google sends the browser back here. Always ends in a redirect, never JSON. */
  @Get('google/callback')
  async callback(@Req() req: Request, @Res() res: Response): Promise<void> {
    this.google.requireConfig();
    const secure = sessionCookieSecure(process.env);
    const flow = parseFlowCookie(parseCookie(req.headers.cookie ?? '')[flowCookieName(secure)]);
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    res.setHeader('Cache-Control', 'no-store');
    // The flow cookie is single use, whatever happens next.
    const cookies = [serializeFlowCookie(null, secure)];
    if (!flow || !state || !safeEqual(state, flow.state)) {
      res.setHeader('Set-Cookie', cookies);
      res.status(400).type('text/plain').send('This sign-in has expired or was started in another browser. Go back and try again.');
      return;
    }
    this.google.hitStart(clientIp(req));

    const finish = (target: string) => {
      res.setHeader('Set-Cookie', cookies);
      res.redirect(302, target);
    };
    const fail = (why: Outcome) =>
      finish(
        flow.client === 'web'
          ? `${webAppUrl()}/signin/?google=${why}`
          : `http://127.0.0.1:${flow.port}/?error=${why}`,
      );

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return fail(req.query.error === 'access_denied' ? 'denied' : 'failed');

    try {
      const user = await this.google.signIn(code, flow);
      if (flow.client === 'web') {
        cookies.push(lucia.createSessionCookie(await this.google.openWebSession(user)).serialize());
        return finish(`${webAppUrl()}${flow.next}`);
      }
      const handoff = await this.google.issueDesktopCode(user, flow.challenge);
      return finish(`http://127.0.0.1:${flow.port}/?code=${handoff}`);
    } catch (e) {
      if (e instanceof GoogleSignInError) return fail(e.reason);
      throw e;
    }
  }

  /** Desktop: the one-time code plus the app's own verifier -> a session token. */
  @Post('google/exchange')
  @HttpCode(200)
  async exchange(
    @Body(new ZodValidationPipe(GoogleExchangeInput)) input: GoogleExchangeInput,
    @Req() req: Request,
  ) {
    const { sessionId, user, deviceId } = await this.google.exchangeDesktopCode(input, clientIp(req));
    return {
      sessionId,
      user: { id: user.id, email: user.email, name: user.name },
      device: deviceId && input.device ? { id: deviceId, label: input.device.label } : undefined,
    };
  }
}
