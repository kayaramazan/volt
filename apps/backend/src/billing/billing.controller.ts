import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { SessionGuard } from '../auth/session.guard';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { BillingService } from './billing.service';
import { AccountBillingService } from './account-billing.service';

@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly accounts: AccountBillingService,
  ) {}

  // ── Team-scoped endpoints (auth required) ────────────────────────────
  @Get('teams/:id/billing')
  @UseGuards(SessionGuard)
  async getStatus(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) teamId: string,
  ) {
    return this.billing.getStatus(user.id, teamId);
  }

  @Post('teams/:id/billing/checkout')
  @UseGuards(SessionGuard)
  async checkout(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) teamId: string,
  ) {
    return this.billing.createCheckoutSession(user.id, teamId, user.email);
  }

  @Post('teams/:id/billing/portal')
  @UseGuards(SessionGuard)
  async portal(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) teamId: string,
  ) {
    return this.billing.createPortalSession(user.id, teamId);
  }

  // ── Polar webhook (no auth — signature-verified) ─────────────────────
  // This route deliberately uses the raw request body (configured in
  // main.ts): the Standard Webhooks signature covers the exact bytes sent.
  @Post('webhooks/polar')
  @HttpCode(200)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('webhook-id') id: string | undefined,
    @Headers('webhook-timestamp') timestamp: string | undefined,
    @Headers('webhook-signature') signature: string | undefined,
    @Body() _body: unknown,
  ) {
    const raw = req.rawBody;
    if (!raw) {
      // Raw-body middleware not active.
      return { received: false, error: 'raw body unavailable' };
    }
    const event = this.billing.verifyWebhook(raw, { id, timestamp, signature });
    // F8-02: re-fetch from Polar, newest fetch wins (the payload only names the subscription).
    await this.accounts.handleEvent(event);
    return { received: true };
  }
}
