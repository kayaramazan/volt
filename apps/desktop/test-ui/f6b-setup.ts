// F6b UI test setup after f2-setup.ts plain: BUSINESS plan, second team workspace "Beta WS".
import './f6b-env';
import fs from 'node:fs';
import { st, api, SCRATCH } from './f4-lib';
import { setSub } from './f8-lib';
(async () => { const s = st();
  setSub({ org: s.team.organizationId }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true });
  const ws2 = (await api('POST', '/workspaces', s.A.token, { name: 'Beta WS', teamId: s.team.id })).body;
  s.ws2 = ws2; fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify(s, null, 1)); console.log('ws2', ws2.id); })();
