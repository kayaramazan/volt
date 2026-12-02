import fs from 'node:fs';
import { env, api, SCRATCH } from './f2-lib';
(async () => { const base = env().smtp; const pw = 'Passw0rd!test1';
  const email = `x-${Date.now()}@example.com`;
  console.log((await api('POST', '/auth/register', undefined, { email, name: 'User X', password: pw }, base)).status);
  fs.writeFileSync(`${SCRATCH}/smtp-state.json`, JSON.stringify({ api: base, email, pw }));
})();
