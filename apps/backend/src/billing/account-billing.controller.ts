import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { SessionGuard } from '../auth/session.guard';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { AccountBillingService } from './account-billing.service';

export const CheckoutBody = z.object({
  plan: z.enum(['PRO', 'BUSINESS']),
  interval: z.enum(['MONTH', 'YEAR']),
  seats: z.number().int().min(1).max(10_000).optional(),
});
export const SeatsBody = z.object({ quantity: z.number().int().min(1).max(10_000) });
export const RefreshBody = z.object({ sessionId: z.string().min(1).max(255).optional() }).default({});

/**
 * F8-02 / F8-09 billing accounts: `kind` is `user` (id `me`) or `org`.
 * Owners manage, company admins read, company members get 403.
 */
@Controller('billing')
@UseGuards(SessionGuard)
export class AccountBillingController {
  constructor(private readonly billing: AccountBillingService) {}

  @Post('user/me/trial')
  @HttpCode(200)
  startTrial(@CurrentUser() user: RequestUser) {
    return this.billing.startUserTrial(user.id);
  }

  @Get(':kind/:id')
  status(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id') id: string) {
    return this.billing.status(user.id, kind, id);
  }

  @Post(':kind/:id/checkout')
  @HttpCode(200)
  checkout(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CheckoutBody)) body: z.infer<typeof CheckoutBody>,
  ) {
    return this.billing.checkout(user, kind, id, body);
  }

  @Post(':kind/:id/portal')
  @HttpCode(200)
  portal(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id') id: string) {
    return this.billing.portal(user.id, kind, id);
  }

  @Post(':kind/:id/seats')
  @HttpCode(200)
  seats(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SeatsBody)) body: z.infer<typeof SeatsBody>,
  ) {
    return this.billing.setSeats(user.id, kind, id, body.quantity);
  }

  @Post(':kind/:id/refresh')
  @HttpCode(200)
  refresh(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RefreshBody)) body: z.infer<typeof RefreshBody>,
  ) {
    return this.billing.refresh(user.id, kind, id, body?.sessionId);
  }
}
