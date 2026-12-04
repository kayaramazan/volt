import { Module } from '@nestjs/common';
import { CollabController } from './collab.controller';
import { CollabService } from './collab.service';
import { AuthModule } from '../auth/auth.module';
import { SyncModule } from '../sync/sync.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, SyncModule, WorkspaceModule, NotificationsModule],
  controllers: [CollabController],
  providers: [CollabService],
})
export class CollabModule {}
