// add a second team workspace "Beta WS" to the seeded team
import fs from 'node:fs';
import { st, api, SCRATCH } from './f3-lib';
(async () => { const s = st(); const ws2 = (await api('POST', '/workspaces', s.A.token, { name: 'Beta WS', teamId: s.team.id }, s.api)).body; s.ws2 = ws2; fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify(s, null, 1)); console.log(ws2.id); })();
