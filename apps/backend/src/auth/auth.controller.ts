import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput,
  WebHandoffExchangeInput,
  WebHandoffInput,
} from '@volt/shared';

import { AuthService } from './auth.service';
import { SessionGuard } from './session.guard';
import { lucia } from './lucia';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { AppError } from '../common/app.error';
import { isWebOrigin } from '../common/web-origins';
import { webAppUrl } from '../billing/stripe.client';
import {
  CurrentUser,
  type RequestUser,
  type RequestWithUser,
} from '../common/decorators/current-user.decorator';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(201)
  async register(@Body(new ZodValidationPipe(RegisterInput)) input: RegisterInput, @Req() req?: Request) {
    return this.auth.register(input, req ? clientIp(req) : undefined);
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(LoginInput)) input: LoginInput,
    @Res({ passthrough: true }) res: Response,
    @Req() req?: Request,
  ) {
    // F8 review #4 (login CSRF): the cookie is issued only to a web Origin,
    // checked before any session exists. Desktop logins get the token only.
    if (input.client === 'web' && !isWebOrigin(originOf(req))) {
      throw new AppError('ORIGIN_NOT_ALLOWED', 403);
    }
    const { sessionId, user, deviceId } = await this.auth.login(input, req ? clientIp(req) : undefined);
    if (input.client === 'web') {
      // F8-09: the web keeps only the HttpOnly cookie; no token in the body.
      res.setHeader('Set-Cookie', lucia.createSessionCookie(sessionId).serialize());
      return { user: { id: user.id, email: user.email, name: user.name } };
    }
    return {
      sessionId,
      user: { id: user.id, email: user.email, name: user.name },
      device: deviceId ? { id: deviceId, label: input.device!.label } : undefined,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Req() req: RequestWithUser, @Res({ passthrough: true }) res: Response) {
    if (req.sessionId) {
      await this.auth.logout(req.sessionId);
    }
    res.setHeader('Set-Cookie', lucia.createBlankSessionCookie().serialize());
  }

  @Get('me')
  @UseGuards(SessionGuard)
  async me(@CurrentUser() user: RequestUser, @Req() req: RequestWithUser) {
    return this.auth.me(user.id, req.deviceId ?? null);
  }

  @Post('change-password')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async changePassword(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(ChangePasswordInput)) input: ChangePasswordInput,
  ) {
    await this.auth.changePassword(user.id, input);
  }

  // ── F2-05: password reset and email verification ──────────

  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(
    @Body(new ZodValidationPipe(ForgotPasswordInput)) input: ForgotPasswordInput,
    @Req() req: Request,
  ) {
    return this.auth.forgotPassword(input.email, clientIp(req));
  }

  @Post('reset-password')
  @HttpCode(200)
  resetPassword(
    @Body(new ZodValidationPipe(ResetPasswordInput)) input: ResetPasswordInput,
    @Req() req: Request,
  ) {
    return this.auth.resetPassword(input, clientIp(req));
  }

  @Post('verify-email')
  @HttpCode(204)
  async verifyEmail(
    @Body(new ZodValidationPipe(VerifyEmailInput)) input: VerifyEmailInput,
    @Req() req: Request,
  ) {
    await this.auth.verifyEmail(input.token, clientIp(req));
  }

  @Post('resend-verification')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async resendVerification(@CurrentUser() user: RequestUser, @Req() req: Request) {
    await this.auth.resendVerification(user.id, clientIp(req));
  }

  // ── F8-09: desktop -> web handoff ───────────────────────

  /** Desktop (Bearer): a one-time 60 s link that signs the browser in. */
  @Post('web-handoff')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async webHandoff(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(WebHandoffInput)) input: WebHandoffInput,
  ) {
    const token = await this.auth.createWebHandoff(user.id, user.email);
    if (!token) throw new AppError('RATE_LIMITED', 429);
    const to = input.to ?? '/account/';
    // 8b review: in the fragment, which never reaches a server log or a Referer.
    const url = `${webAppUrl()}/account/handoff/#token=${encodeURIComponent(token)}&to=${encodeURIComponent(to)}`;
    return { url, expiresInSeconds: 60 };
  }

  /** Web landing page: exchanges the token for the session cookie. WEB_ORIGINS only. */
  @Post('web-handoff/exchange')
  @HttpCode(200)
  async exchangeWebHandoff(
    @Body(new ZodValidationPipe(WebHandoffExchangeInput)) input: WebHandoffExchangeInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!isWebOrigin(originOf(req))) {
      throw new AppError('TOKEN_INVALID', 403);
    }
    const { sessionId, user } = await this.auth.exchangeWebHandoff(input.token);
    res.setHeader('Set-Cookie', lucia.createSessionCookie(sessionId).serialize());
    return { user: { id: user.id, email: user.email, name: user.name } };
  }

  @Delete('devices/:id')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async revokeDevice(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.auth.revokeDevice(user.id, id);
  }
}

/** Client IP as resolved by express (`trust proxy` is set in main.ts). */
export function clientIp(req: Pick<Request, 'ip' | 'socket'>): string {
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

function originOf(req?: Request): string | undefined {
  const origin = req?.headers?.origin;
  return typeof origin === 'string' ? origin : undefined;
}
