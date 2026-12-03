import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { TeamModule } from '../team/team.module';
import { AuditModule } from '../audit/audit.module';
import { CompanyModule } from '../company/company.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { AccountBillingController } from './account-billing.controller';
import { AccountBillingService } from './account-billing.service';

@Module({
  imports: [AuthModule, TeamModule, AuditModule, CompanyModule],
  controllers: [BillingController, AccountBillingController],
  providers: [
    BillingService,
    AccountBillingService,
  ],
  exports: [BillingService, AccountBillingService],
})
export class BillingModule {}
