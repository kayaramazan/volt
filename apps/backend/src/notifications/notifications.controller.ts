import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ListNotificationsInput, MarkReadInput } from '@volt/shared';

import { NotificationService } from './notification.service';
import { SessionGuard } from '../auth/session.guard';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';

/** F5-02. Every user reads and marks only their own rows (scoped in the service). */
@Controller('notifications')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(new ZodValidationPipe(ListNotificationsInput)) q: { before?: string },
  ) {
    return this.notifications.list(user, q.before);
  }

  @Get('unread-count')
  unread(@CurrentUser() user: RequestUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Post('read')
  @HttpCode(200)
  read(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(MarkReadInput)) input: MarkReadInput,
  ) {
    return this.notifications.markRead(user.id, input);
  }
}
