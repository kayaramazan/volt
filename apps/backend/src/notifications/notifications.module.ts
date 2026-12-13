import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationService } from './notification.service';
import { NotificationMailer } from './notification-mailer';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [NotificationService, NotificationMailer],
  exports: [NotificationService, NotificationMailer],
})
export class NotificationsModule {}
