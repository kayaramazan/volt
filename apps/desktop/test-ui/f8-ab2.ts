import './f8-env';
import os from 'node:os';
import { launch } from './launcher';
import { SCRATCH, sleep, env } from './f8-lib';
const BASE = `${SCRATCH}/../base/apps/desktop`; const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
(async () => { const e = env(); const r: any = { branch: [], main: [] };
  for (let i = 0; i < 12; i++) for (const sd of (i % 2 ? ['main', 'branch'] : ['branch', 'main'])) { const app = await launch({ ...(sd === 'main' ? { appDir: BASE } : {}), userDataDir: `${SCRATCH}/ud-ab2-${sd}-${Date.now()}`, env: { VOLT_API_URL: e.plain } }); r[sd].push(Math.round(app.startupMs)); console.log(sd, Math.round(app.startupMs), 'load', os.loadavg()[0].toFixed(1)); await sleep(1500); await app.close(); }
  console.log('startup branch median', med(r.branch), JSON.stringify(r.branch)); console.log('startup main median', med(r.main), JSON.stringify(r.main)); process.exit(0); })();
