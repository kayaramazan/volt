// Launch the Electron apps (A/B/C) detached, each with its own scratch data dir.
//   tsx test-ui/f2-apps.ts A:plain B:plain
import fs from 'node:fs';
import { launch } from './launcher';
import { env, PORTS, SCRATCH, type Who } from './f2-lib';
(async () => {
  const e = env();
  for (const arg of process.argv.slice(2)) {
    const [who, be] = arg.split(':') as [Who, 'plain' | 'smtp'];
    const dir = `${SCRATCH}/ud-${who}`; fs.mkdirSync(dir, { recursive: true });
    const app = await launch({ userDataDir: dir, port: PORTS[who], env: { VOLT_API_URL: e[be] } });
    console.log(who, 'pid', app.pid, 'startupMs', Math.round(app.startupMs));
    await app.browser.close().catch(() => {});
  }
})();
