import { Global, Module } from '@nestjs/common';
import { EntitlementService } from './entitlement.service';

/** F8-03: the only place that reads PLANS or Subscription for limits.
 *  Global so team, workspace, sync, billing and org services can inject it
 *  without import cycles (it depends on nothing but prisma). */
@Global()
@Module({
  providers: [EntitlementService],
  exports: [EntitlementService],
})
export class EntitlementsModule {}
