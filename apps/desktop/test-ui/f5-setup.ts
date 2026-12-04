// F5 UI test: plan BUSINESS for the team org (SQL) after f2-setup.ts plain. tsx test-ui/f5-setup.ts [PLAN]
import './f4-env';
import { st } from './f4-lib';
import { setSub } from './f8-lib';
const plan = process.argv[2] ?? 'BUSINESS';
setSub({ org: st().team.organizationId }, { plan, status: 'ACTIVE', seats: 5, paid: plan !== 'FREE' });
console.log('plan', plan);
