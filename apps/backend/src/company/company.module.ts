import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../audit/audit.service';
import { CompanyController } from './company.controller';
import { CompanyService } from './company.service';
import { AccountNotifier } from './account-notifier';

/** F8-01 companies. Depends on nothing team-related, so TeamModule and
 *  BillingModule can import it without a cycle. AuditService is stateless
 *  (global prisma); providing it here avoids AuditModule's TeamModule import. */
@Module({
  imports: [AuthModule],
  controllers: [CompanyController],
  providers: [CompanyService, AuditService, AccountNotifier],
  exports: [CompanyService, AccountNotifier],
})
export class CompanyModule {}
