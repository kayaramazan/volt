import { Module } from '@nestjs/common';

import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { TeamModule } from './team/team.module';
import { WorkspaceModule } from './workspace/workspace.module';
import { SyncModule } from './sync/sync.module';
import { TrpcModule } from './trpc/trpc.module';
import { AuditModule } from './audit/audit.module';
import { BillingModule } from './billing/billing.module';
import { HealthController } from './common/health.controller';
import { LinkPageController } from './common/link-page.controller';
import { MailModule } from './mail/mail.module';
import { EntitlementsModule } from './entitlements/entitlements.module';
import { CompanyModule } from './company/company.module';

@Module({
  imports: [
    MailModule,
    EntitlementsModule,
    AuthModule,
    UserModule,
    TeamModule,
    WorkspaceModule,
    SyncModule,
    TrpcModule,
    AuditModule,
    BillingModule,
    CompanyModule,
  ],
  controllers: [HealthController, LinkPageController],
})
export class AppModule {}
