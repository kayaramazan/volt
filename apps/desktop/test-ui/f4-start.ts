// start app(s) A/B/C with open-external log hook: tsx test-ui/f4-start.ts A B [--fresh]
import './f4-env';
import fs from 'node:fs';
import { PORTS, PROXY, dirOf, SCRATCH, type Who } from './f4-lib';
import { launch } from './launcher';
(async () => { const fresh = process.argv.includes('--fresh');
  for (const w of process.argv.slice(2).filter((a) => !a.startsWith('--')) as Who[]) {
    if (fresh) fs.rmSync(dirOf(w), { recursive: true, force: true }); fs.mkdirSync(dirOf(w), { recursive: true });
    const app = await launch({ userDataDir: dirOf(w), port: PORTS[w], env: { VOLT_API_URL: `http://127.0.0.1:${PROXY[w]}`, VOLT_WEB_URL: 'http://localhost:3000', NODE_OPTIONS: `--require ${__dirname}/f8-hook.js`, F8_OPEN_LOG: `${SCRATCH}/open-${w}.log` } });
    console.log(w, app.pid); await app.browser.close().catch(() => {}); }
  process.exit(0); })();
